import type { FilterConfig, FilterRule } from "../types/config";
import type { HighlightRange, LiveMessage, MessageHighlight } from "../types/danmaku";
import { FOLLOWED_USERNAME_COLOR } from "./usernameColor";

export const HIGHLIGHT_COLOR = "#ffcd67";

export function createRuleId() {
  if ("randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function ruleColor(rule: Pick<FilterRule, "target" | "highlightColor">) {
  if (rule.highlightColor && /^#[0-9a-f]{6}$/i.test(rule.highlightColor)) return rule.highlightColor;
  return rule.target === "senderUid" ? FOLLOWED_USERNAME_COLOR : HIGHLIGHT_COLOR;
}

export type FilterDecision = {
  visible: boolean;
  highlighted: boolean;
  followedUser: boolean;
  highlight?: MessageHighlight;
  pauseFanMedalRuleIds: string[];
};

type FilterTrace = { rules: FilterRule[]; blockedWords: string[] };

export function testFilterConfig(message: LiveMessage, filter: FilterConfig) {
  const hits: FilterTrace = { rules: [], blockedWords: [] };
  const decision = applyFilterConfig(message, filter, undefined, hits);
  return { decision, hits };
}

export function applyFilterConfig(
  message: LiveMessage,
  filter: FilterConfig,
  runtime: { pausedFanMedalRuleIds: ReadonlySet<string>; counts?: { byWord: number; byRule: number } } = {
    pausedFanMedalRuleIds: new Set(),
  },
  hits?: FilterTrace,
): FilterDecision {
  const blockedWords = filter.blockedWords
    .map((word) => word.trim())
    .filter(Boolean);
  const pauseFanMedalRuleIds = new Set(
    message.kind === "danmaku" &&
      message.currentRoomFanMedal === "unknown"
      ? filter.rules
          .filter(
            (rule) =>
              rule.enabled &&
              Boolean(rule.value.trim()) &&
              rule.target === "currentRoomFanMedal" &&
              !runtime.pausedFanMedalRuleIds.has(rule.id),
          )
          .map((rule) => rule.id)
      : [],
  );

  // 正常渲染在首条隐藏规则处停止，离线测试还需列出其他命中。
  const matchesWord = (word: string) => message.text.includes(word);
  if (hits) hits.blockedWords = blockedWords.filter(matchesWord);
  let hidden = hits ? hits.blockedWords.length > 0 : blockedWords.some(matchesWord);
  if (hidden && runtime.counts) runtime.counts.byWord++;
  let highlight: MessageHighlight | undefined;
  let colors: string[] | undefined;
  for (const rule of filter.rules) {
    if (hidden && !hits) break;
    if (!rule.enabled || !rule.value.trim()) {
      continue;
    }
    if (
      rule.target === "currentRoomFanMedal" &&
      runtime.pausedFanMedalRuleIds.has(rule.id)
    ) {
      continue;
    }
    if (
      rule.target === "currentRoomFanMedal" &&
      message.kind === "danmaku" &&
      message.currentRoomFanMedal === "unknown"
    ) {
      continue;
    }
    const mark = !hidden && message.kind === "danmaku" && rule.action === "highlight" && rule.target === "text"
      ? (start: number, end: number) => {
          if (end <= start) return;
          colors ??= [];
          const color = ruleColor(rule);
          // 重叠区按规则顺序优先着色。
          for (let index = start; index < end; index++) colors[index] ??= color;
        } : undefined;
    if (!matchesRule(message, rule, mark)) {
      continue;
    }
    hits?.rules.push(rule);
    if (!hidden && rule.action === "hide") {
      if (runtime.counts) runtime.counts.byRule++;
      hidden = true;
    }
    if (!hidden && rule.action === "highlight") {
      highlight ??= {};
      if (rule.target === "senderUid" && rule.operator === "equals") {
        highlight.followColor ??= ruleColor(rule);
      } else {
        highlight.color ??= ruleColor(rule);
      }
    }
  }

  if (hidden) highlight = undefined;
  if (highlight && colors) highlight.ranges = colorRanges(colors);
  return {
    visible: !hidden,
    highlighted: Boolean(highlight?.color),
    followedUser: Boolean(highlight?.followColor),
    highlight,
    pauseFanMedalRuleIds: [...pauseFanMedalRuleIds],
  };
}

function colorRanges(colors: string[]) {
  const ranges: HighlightRange[] = [];
  colors.forEach((color, index) => {
    const last = ranges[ranges.length - 1];
    if (last?.end === index && last.color === color) last.end++;
    else ranges.push({ start: index, end: index + 1, color });
  });
  return ranges;
}

type Mark = (start: number, end: number) => void;

function matchesRule(message: LiveMessage, rule: FilterRule, mark?: Mark) {
  if (rule.target === "senderUid") {
    return (
      rule.operator === "equals" &&
      Number.isInteger(message.senderUid) &&
      (message.senderUid ?? 0) > 0 &&
      message.senderUid?.toString() === rule.value.trim()
    );
  }

  const candidate = candidateValue(message, rule);
  if (candidate === null || candidate === "") {
    return false;
  }

  const expected = rule.value.trim();
  switch (rule.operator) {
    case "equals":
      if (candidate !== expected) return false;
      mark?.(0, candidate.length);
      return true;
    case "startsWith":
      if (!candidate.startsWith(expected)) return false;
      mark?.(0, expected.length);
      return true;
    case "endsWith":
      if (!candidate.endsWith(expected)) return false;
      mark?.(candidate.length - expected.length, candidate.length);
      return true;
    case "regex":
      return matchesRegex(candidate, expected, mark);
    case "contains":
    default: {
      if (!mark) return candidate.includes(expected);
      let start = candidate.indexOf(expected);
      if (start < 0) return false;
      while (start >= 0) {
        mark(start, start + expected.length);
        start = candidate.indexOf(expected, start + expected.length);
      }
      return true;
    }
  }
}

function candidateValue(message: LiveMessage, rule: FilterRule): string | null {
  switch (rule.target) {
    case "user":
      return message.user;
    case "senderUid":
      return null;
    case "currentRoomFanMedal":
      return message.kind === "danmaku"
        ? (message.currentRoomFanMedal ?? null)
        : null;
    case "text":
      return message.text;
    default:
      return null;
  }
}

const REGEX_CACHE_LIMIT = 256;
const regexCache = new Map<string, RegExp | null>();

function matchesRegex(candidate: string, pattern: string, mark?: Mark) {
  if (!regexCache.has(pattern)) {
    let compiled: RegExp | null;
    try { compiled = new RegExp(pattern, "g"); } catch { compiled = null; }
    if (regexCache.size >= REGEX_CACHE_LIMIT) {
      regexCache.delete(regexCache.keys().next().value!);
    }
    regexCache.set(pattern, compiled);
  }
  const regex = regexCache.get(pattern);
  if (!regex) return false;
  regex.lastIndex = 0;
  if (!mark) return regex.test(candidate);
  let matched = false;
  for (const match of candidate.matchAll(regex)) {
    matched = true;
    mark(match.index, match.index + match[0].length);
  }
  return matched;
}
