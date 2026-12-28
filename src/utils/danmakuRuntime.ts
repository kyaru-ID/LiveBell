import type { AppConfig } from "../types/config";
import type {
  DisplayMessageItem,
  LiveMessage,
  LiveMessageSegment,
  QueuedLiveMessage,
} from "../types/danmaku";

export const DANMAKU_FLUSH_INTERVAL_MS = 100;
export const MIN_TRACK_COUNT = 3;
export const TRACK_HEIGHT = 38;
export const MAX_PENDING_QUEUE = 200;
export const MAX_REQUEUE_LATENCY_MS = 3000;

const MIN_LANE_GAP_PX = 120;
const EMOTE_RENDER_HEIGHT_RATIO = 1.55;
const EMOTE_RENDER_MAX_HEIGHT = 34;
const EMOTE_FALLBACK_WIDTH_RATIO = 1.8;
const SEGMENT_GAP_PX = 2;
const SUPER_CHAT_DEFAULT_SCROLL_DURATION_RATIO = 1.2;
const SUPER_CHAT_MAX_SCROLL_DURATION_SECONDS = 45;

type Density = AppConfig["appearance"]["density"];

export type DensityLimits = {
  maxItems: number;
  perFlush: number;
};

const DENSITY_PER_TRACK: Record<
  Density,
  { itemsPerTrack: number; perFlushPerTrack: number }
> = {
  low: { itemsPerTrack: 1.5, perFlushPerTrack: 0.2 },
  medium: { itemsPerTrack: 3.0, perFlushPerTrack: 0.5 },
  high: { itemsPerTrack: 5.0, perFlushPerTrack: 1.0 },
};

export function calcDensityLimits(
  density: Density,
  trackCount: number,
): DensityLimits {
  const cfg = DENSITY_PER_TRACK[density];
  return {
    maxItems: Math.max(
      MIN_TRACK_COUNT,
      Math.ceil(cfg.itemsPerTrack * trackCount),
    ),
    perFlush: Math.max(1, Math.ceil(cfg.perFlushPerTrack * trackCount)),
  };
}

export function estimateTextWidth(text: string, fontSize: number) {
  return Array.from(text).reduce((width, character) => {
    return width + (character.charCodeAt(0) <= 0x7f ? fontSize * 0.56 : fontSize);
  }, 0);
}

export type TextMeasure = (text: string, size: number, weight: number) => number;

/** 与 DanmakuMessageContent 采用相同的来源、昵称、表情及礼物显示规则。 */
export function estimateMessageWidth(
  message: DisplayMessageItem, fontSize: number, showUsername: boolean,
  showEmotes: boolean, emoteScale: number, measure: TextMeasure = estimateTextWidth,
) {
  const sc = message.kind === "super_chat";
  const username = (showUsername || message.followedUser) && message.user;
  const parts: number[] = [];
  if (message.sourceLabel) {
    const size = fontSize * 0.66;
    parts.push(Math.min(8 * size, measure(message.sourceLabel, size, 750)) + 0.84 * size + 2);
  }
  if (sc) {
    const badge = message.superChatPrice ? "SC ¥" + message.superChatPrice : "SC";
    parts.push(measure(badge, fontSize * 0.72, 800) + 12);
  }
  if (username) parts.push(measure(username + ": ", fontSize, 800));
  const weight = sc ? 760 : message.kind === "guard" ? 750 : message.highlighted ? 800 : 650;
  if (message.kind === "gift" && message.giftIcon) parts.push(fontSize * 1.15 + 4);
  if (!sc && showEmotes && message.segments?.length) {
    for (const segment of message.segments) {
      parts.push(segment.type === "emote" && segment.url
        ? estimateSegmentWidth(segment, fontSize, emoteScale)
        : measure(segment.text, fontSize, weight));
    }
  } else {
    const prefix = username && (message.kind === "gift" || message.kind === "guard") ? username + " " : "";
    const text = prefix && message.text.startsWith(prefix) ? message.text.slice(prefix.length) : message.text;
    parts.push(measure(text, fontSize, weight));
  }
  const padding = sc ? 21 : message.highlighted || message.followedUser ? 1.4 * fontSize : 0;
  return Math.max(80, parts.reduce((total, part) => total + part, 0) + (parts.length - 1) * (sc ? 6 : SEGMENT_GAP_PX) + padding);
}

function estimateSegmentWidth(
  segment: LiveMessageSegment,
  fontSize: number,
  emoteScale: number,
) {
  if (segment.type === "text" || !segment.url) {
    return estimateTextWidth(segment.text, fontSize);
  }

  // 与 App.css 的 .danmaku-emote / .danmaku-emote.is-room 保持一致：
  // 默认小表情与文字同高（1em），只有房间 / 收藏集大表情才乘「表情大小」缩放。
  // 这里算错会让轨道按错误宽度排布，直接表现为叠字。
  const isRoom = segment.isRoomEmote === true;
  const renderedHeight = isRoom
    ? Math.min(
        fontSize * EMOTE_RENDER_HEIGHT_RATIO * emoteScale,
        EMOTE_RENDER_MAX_HEIGHT * emoteScale,
      )
    : fontSize;
  if (segment.width && segment.height && segment.height > 0) {
    return (segment.width / segment.height) * renderedHeight;
  }
  return fontSize * EMOTE_FALLBACK_WIDTH_RATIO * (isRoom ? emoteScale : 1);
}

export function resolveSuperChatDurationMultiplier(price?: number) {
  if (price === undefined || !Number.isFinite(price) || price < 30) {
    return SUPER_CHAT_DEFAULT_SCROLL_DURATION_RATIO;
  }
  if (price >= 2000) return 2.25;
  if (price >= 1000) return 2;
  if (price >= 500) return 1.75;
  if (price >= 100) return 1.55;
  if (price >= 50) return 1.4;
  return 1.3;
}

export type LiveMotion = { fontSize: number; startX: number; distance: number; duration: number; speed: number };

export function createLiveMotion(
  viewport: number,
  width: number,
  fontSize: number,
  scrollDuration: number,
  scPrice?: number,
): LiveMotion {
  const distance = viewport + width + 64;
  const speed = (viewport + 12 * fontSize + 64) / scrollDuration;
  const duration = scPrice === undefined ? distance / speed : Math.min(
    distance / speed * resolveSuperChatDurationMultiplier(scPrice),
    SUPER_CHAT_MAX_SCROLL_DURATION_SECONDS,
  );
  return { fontSize, startX: viewport + 32, distance, duration, speed: distance / duration };
}

export type LiveFlight = {
  queuedAt: number;
  video: boolean;
  paused?: boolean;
  track: number;
  span?: number;
  right: number;
  startedAt: number;
  speed: number;
};

export function trackReadyTimes(
  flights: Iterable<LiveFlight>,
  trackCount: number,
  motion: LiveMotion,
  now: number,
  span = 1,
) {
  const available = Array<number>(trackCount).fill(now);
  // 同轨同时满足入口留白和出界前不追及。较慢的 SC 会推迟后续普通弹幕入场。
  const clearance = motion.startX - MIN_LANE_GAP_PX;
  for (const flight of flights) {
    const track = flight.track % trackCount;
    const first = Math.max(0, track - span + 1);
    const end = Math.min(trackCount, track + (flight.span ?? 1));
    if (first >= end) continue;
    const exitAt = flight.startedAt + 1000 * flight.right / flight.speed;
    const safeAt = flight.paused ? Infinity : exitAt - 1000 * Math.max(0, clearance) / Math.max(motion.speed, flight.speed);
    for (let index = first; index < end; index++) {
      available[index] = Math.max(available[index], safeAt);
    }
  }
  for (let i = Math.max(0, trackCount - span + 1); i < trackCount; i++) available[i] = Infinity;
  return available;
}

export function nextLiveTrack(
  flights: Iterable<LiveFlight>, trackCount: number, motion: LiveMotion,
  now: number, cursor: number, span = 1, reserve = 0,
) {
  if (trackCount <= 0) return { track: -1, at: Infinity };
  const available = trackReadyTimes(flights, trackCount, motion, now, span);
  const positions = Math.max(1, trackCount - span + 1 - reserve);
  let track = cursor % positions;
  for (let offset = 1; offset < positions; offset++) {
    const index = (cursor + offset) % positions;
    if (available[index] < available[track]) track = index;
  }
  return { track, at: available[track] };
}

export function isMessageTypeVisible(message: LiveMessage, config: AppConfig) {
  // 抽奖弹幕本身是普通弹幕，但观众一参与抽奖就会刷满整屏，所以单独给一个开关。
  if (message.kind === "danmaku" && message.isLottery) {
    return config.messageDisplay.showLottery;
  }

  switch (message.kind) {
    case "gift":
      return config.messageDisplay.showGift;
    case "guard":
      return config.messageDisplay.showGuard;
    case "super_chat":
      return config.messageDisplay.showSuperChat;
    case "danmaku":
    default:
      return config.messageDisplay.showDanmaku;
  }
}

export function isProtectedMessage(
  message: Pick<
    QueuedLiveMessage,
    "kind" | "isSelf" | "followedUser" | "highlighted"
  >,
) {
  return (
    message.followedUser === true ||
    message.isSelf === true ||
    message.kind === "super_chat" ||
    message.kind === "guard" ||
    message.kind === "gift"
  );
}
