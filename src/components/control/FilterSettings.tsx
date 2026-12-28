import { useRef, useState } from "react";
import {
  DEFAULT_APP_CONFIG,
  type AppConfig,
  type FilterAction,
  type FilterOperator,
  type FilterRule,
  type FilterTarget,
} from "../../types/config";
import type { FilterRuntimeStatus } from "../../types/filterRuntime";
import { classNames } from "../../utils/classNames";
import { createRuleId, ruleColor } from "../../utils/filterRules";
import { ColorSelector } from "./DanmakuAppearance";
import { BlockedWordsEditor } from "./BlockedWordsEditor";
import { FilterRuleTester, HighlightPreview } from "./FilterRuleTester";
import { Button, Input, Select, Toggle } from "../ui";
import { EmptyState, SettingsPage, SettingsSection } from "./settings-ui";

type FilterSettingsProps = {
  config?: AppConfig;
  onBlockedWordsChange?: (words: string[]) => void | Promise<void>;
  onRulesChange: (rules: FilterRule[]) => void | Promise<void>;
  roomLabels?: ReadonlyMap<number, string>;
  rules: FilterRule[];
  runtimeStatus: FilterRuntimeStatus;
};

const TARGET_LABELS: Record<FilterTarget, string> = {
  text: "弹幕内容",
  user: "用户名",
  senderUid: "用户 UID",
  currentRoomFanMedal: "本房粉丝牌",
};

const OPERATOR_LABELS: Record<FilterOperator, string> = {
  contains: "包含",
  equals: "等于",
  startsWith: "开头是",
  endsWith: "结尾是",
  regex: "正则",
};

const ACTION_LABELS: Record<FilterAction, string> = {
  hide: "隐藏",
  highlight: "高亮",
};

const VALUE_PLACEHOLDERS: Record<FilterTarget, string> = {
  text: "匹配内容",
  user: "匹配用户名",
  senderUid: "输入用户 UID",
  currentRoomFanMedal: "yes / no",
};

function isFollowedUserRule(rule: FilterRule) {
  return (
    rule.enabled &&
    rule.target === "senderUid" &&
    rule.operator === "equals" &&
    rule.action === "highlight" &&
    /^[1-9]\d*$/.test(rule.value.trim())
  );
}

export function FilterSettings({
  config = DEFAULT_APP_CONFIG,
  onBlockedWordsChange,
  onRulesChange,
  roomLabels,
  rules,
  runtimeStatus,
}: FilterSettingsProps) {
  const [target, setTarget] = useState<FilterTarget>("text");
  const [operator, setOperator] = useState<FilterOperator>("contains");
  const [action, setAction] = useState<FilterAction>("hide");
  const [value, setValue] = useState("");
  const [name, setName] = useState("");
  const [ruleError, setRuleError] = useState("");
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [editingId, setEditingId] = useState<string>();
  const [highlightColor, setHighlightColor] = useState<string>();
  const editing = rules.find(rule => rule.id === editingId);
  const form = useRef<HTMLDivElement>(null);
  const enabledFanRuleIds = new Set(
    rules
      .filter(
        (rule) => rule.enabled && rule.target === "currentRoomFanMedal",
      )
      .map((rule) => rule.id),
  );
  const pausedFanMedalRooms = runtimeStatus.rooms.filter((room) =>
    room.pausedFanMedalRuleIds.some((ruleId) =>
      enabledFanRuleIds.has(ruleId),
    ),
  );

  function changeTarget(nextTarget: FilterTarget) {
    setTarget(nextTarget);
    setRuleError("");
    if (target === "currentRoomFanMedal") setValue("");
    if (nextTarget === "senderUid") {
      setOperator("equals");
    } else if (nextTarget === "currentRoomFanMedal") {
      setOperator("equals");
      setValue("no");
    }
  }

  function setDraft(rule?: FilterRule) {
    setEditingId(rule?.id);
    setTarget(rule?.target ?? "text");
    setOperator(rule?.operator ?? "contains");
    setAction(rule?.action ?? "hide");
    setValue(rule?.value ?? "");
    setName(rule?.name ?? "");
    setHighlightColor(rule?.highlightColor);
    setRuleError("");
    if (rule) form.current?.scrollIntoView?.({ block: "start" });
  }

  async function persist(save: () => void | Promise<void>) {
    if (saving) return false;
    setSaving(true);
    setSaveError("");
    try {
      await save();
      return true;
    } catch {
      setSaveError("过滤设置保存失败，已保留原设置，请重试。");
      return false;
    } finally {
      setSaving(false);
    }
  }

  const saveRules = (next: FilterRule[]) => persist(() => onRulesChange(next));

  async function saveRule() {
    const trimmedValue = value.trim();
    if (!trimmedValue) {
      setRuleError("规则内容不能为空");
      return;
    }
    if (target === "senderUid" && (!/^[1-9]\d*$/.test(trimmedValue) || !Number.isSafeInteger(Number(trimmedValue)))) {
      setRuleError("UID 必须是大于 0 的十进制整数");
      return;
    }
    if (operator === "regex") {
      try { new RegExp(trimmedValue); } catch {
        setRuleError("正则表达式无效，请检查括号和转义符");
        return;
      }
    }

    setRuleError("");
    const displayName =
      name.trim() ||
      `${TARGET_LABELS[target]} ${OPERATOR_LABELS[operator]} ${trimmedValue}`;
    const next = {
      id: editing?.id ?? createRuleId(),
      enabled: editing?.enabled ?? true,
      name: displayName,
      target, operator, value: trimmedValue, action,
      ...(action === "highlight" && highlightColor ? { highlightColor } : {}),
    };
    const saved = await saveRules(editing ? rules.map(rule => rule.id === editing.id ? next : rule) : [...rules, next]);
    if (saved) setDraft();
  }

  function updateRule(ruleId: string, patch: Partial<FilterRule>) {
    void saveRules(
      rules.map((rule) =>
        rule.id === ruleId
          ? {
            ...rule,
            ...patch,
          }
          : rule,
      ),
    );
  }

  async function deleteRule(ruleId: string) {
    if (await saveRules(rules.filter((rule) => rule.id !== ruleId)) && editingId === ruleId) setDraft();
  }

  return (
    <SettingsPage>
      {testing && <FilterRuleTester config={{ ...config, filter: { ...config.filter, rules } }} onBack={() => setTesting(false)} />}
      <fieldset hidden={testing} disabled={saving} aria-busy={saving} className={testing ? "hidden" : "m-0 grid min-w-0 grid-cols-1 gap-3 border-0 p-0"}>
      {pausedFanMedalRooms.map((room) => (
        <p
          className="drift-theme-transition m-0 rounded-lg border border-[var(--drift-ui-warning-border)] bg-[var(--drift-ui-warning-soft)] px-3 py-2 text-[12px] leading-5 text-[var(--drift-ui-warning)]"
          key={room.roomId}
          role="alert"
        >
          {roomLabels?.get(room.roomId) ?? `房间 ${room.roomId}`} 的粉丝牌协议无法确认，本次连接已暂停相关规则；重新连接后重试
        </p>
      ))}
      <SettingsSection
        actions={
          <Button size="sm" onClick={() => setTesting(true)}>规则测试</Button>
        }
        title={editing ? "编辑规则" : "新增规则"}
      >
        <div ref={form} className="grid min-w-0 grid-cols-2 items-end gap-3 px-4 py-4 max-[519px]:grid-cols-1">
          <label className="col-span-2 grid min-w-0 gap-1.5 text-[12px] font-semibold text-drift-ink max-[519px]:col-span-1">
            规则名称（可选）
            <Input
              className="min-w-0 font-normal"
              onChange={(event) => setName(event.currentTarget.value)}
              placeholder="规则名称"
              value={name}
            />
          </label>
          <label className="grid min-w-0 gap-1.5 text-[12px] font-semibold text-drift-ink">
            规则目标
            <Select
              aria-label="规则目标"
              className="min-w-0"
              onChange={(event) =>
                changeTarget(event.currentTarget.value as FilterTarget)
              }
              value={target}
            >
              {Object.entries(TARGET_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </Select>
          </label>
          <label className="grid min-w-0 gap-1.5 text-[12px] font-semibold text-drift-ink">
            匹配方式
            <Select
              aria-label="匹配方式"
              className="min-w-0"
              disabled={
                target === "senderUid" || target === "currentRoomFanMedal"
              }
              onChange={(event) =>
                setOperator(event.currentTarget.value as FilterOperator)
              }
              value={operator}
            >
              {Object.entries(OPERATOR_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </Select>
          </label>
          <label className="grid min-w-0 gap-1.5 text-[12px] font-semibold text-drift-ink">
            {target === "currentRoomFanMedal" ? "粉丝牌状态" : "匹配内容"}
            {target === "currentRoomFanMedal" ? (
              <Select aria-label="粉丝牌状态" className="min-w-0" onChange={(event) => setValue(event.currentTarget.value)} value={value}>
                <option value="yes">已佩戴</option>
                <option value="no">未佩戴</option>
              </Select>
            ) : (
              <Input aria-label="规则值" className="min-w-0 font-normal" onChange={(event) => setValue(event.currentTarget.value)} placeholder={VALUE_PLACEHOLDERS[target]} value={value} />
            )}
          </label>
          <label className="grid min-w-0 gap-1.5 text-[12px] font-semibold text-drift-ink">
            规则动作
            <Select
              aria-label="规则动作"
              className="min-w-0"
              onChange={(event) =>
                setAction(event.currentTarget.value as FilterAction)
              }
              value={action}
            >
              {Object.entries(ACTION_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </Select>
          </label>
          {action === "highlight" && (
            <>
              <div className="col-span-full flex flex-wrap items-center justify-between gap-2 text-[12px] font-semibold">
                <span>{target === "senderUid" ? "关注颜色" : "高亮颜色"}</span>
                <ColorSelector label="高亮颜色" value={ruleColor({ target, highlightColor })} onChange={setHighlightColor} />
                <Button size="sm" variant="ghost" disabled={!highlightColor} onClick={() => setHighlightColor(undefined)}>恢复默认色</Button>
              </div>
              <HighlightPreview rule={{ target, operator, value, highlightColor }} appearance={config.appearance} />
            </>
          )}
          <div className="col-span-full flex justify-end gap-2">
            {editing && <Button onClick={() => setDraft()}>取消编辑</Button>}
            <Button onClick={saveRule} variant="primary">{editing ? "保存修改" : "新增规则"}</Button>
          </div>
        </div>
        {ruleError ? (
          <p
            className="drift-theme-transition m-0 border-t border-drift-line px-3 py-2 text-[12px] text-[var(--drift-ui-warning)]"
            role="alert"
          >
            {ruleError}
          </p>
        ) : null}
      </SettingsSection>

      {onBlockedWordsChange && <BlockedWordsEditor words={config.filter.blockedWords}
        onSave={words => persist(() => onBlockedWordsChange(words))} />}
      <SettingsSection
        actions={
          <span className="drift-theme-transition text-[11px] text-[var(--drift-ui-muted)]">{rules.length} 条</span>
        }
        title="规则列表"
      >
        {rules.length === 0 ? (
          <div className="p-3">
            <EmptyState
              description="填写上方表单后新增第一条规则。"
              title="暂无过滤规则"
            />
          </div>
        ) : (
          <div className="grid min-w-0">
            {rules.map((rule) => (
              <div
                className="drift-theme-transition grid min-w-0 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 border-t border-drift-line px-3 py-2.5 first:border-t-0 max-[519px]:grid-cols-[minmax(0,1fr)_auto]"
                key={rule.id}
              >
                <div className="grid min-w-0 gap-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <Toggle
                      aria-label={`启用规则 ${rule.name}`}
                      checked={rule.enabled}
                      onCheckedChange={(checked) =>
                        updateRule(rule.id, { enabled: checked })
                      }
                    />
                    <span className="drift-theme-transition min-w-0 truncate text-[13px] font-semibold text-drift-ink">
                      {rule.name}
                    </span>
                  </div>
                  <span className="drift-theme-transition min-w-0 truncate text-[11px] text-[var(--drift-ui-muted)]">
                    {TARGET_LABELS[rule.target]} · {OPERATOR_LABELS[rule.operator]} ·{" "}
                    {rule.value}
                  </span>
                </div>
                <span
                  className={classNames(
                    "drift-theme-transition shrink-0 rounded-full border px-1.5 py-0.5 text-[11px] font-bold",
                    isFollowedUserRule(rule)
                      ? "border-[var(--drift-ui-followed-border)] bg-[var(--drift-ui-followed-soft)] text-[var(--drift-ui-followed)]"
                      : rule.action === "hide"
                        ? "border-[var(--drift-ui-danger-border)] bg-[var(--drift-ui-danger-soft)] text-[var(--drift-ui-danger)]"
                        : "border-[var(--drift-ui-signal)] bg-[var(--drift-ui-selected)] text-[var(--drift-ui-signal-text)]",
                  )}
                >
                  {rule.action === "highlight" && <span className="mr-1 inline-block size-2 rounded-full" style={{ backgroundColor: ruleColor(rule) }} />}
                  {isFollowedUserRule(rule)
                    ? "关注高亮"
                    : ACTION_LABELS[rule.action]}
                </span>
                <div className="flex justify-end gap-1 max-[519px]:col-span-full">
                  <Button size="sm" onClick={() => setDraft(rule)}>编辑</Button>
                  <Button size="sm" variant="danger" onClick={() => deleteRule(rule.id)}>删除</Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </SettingsSection>
      </fieldset>
      {!testing && saveError && <p role="alert" className="sticky bottom-0 m-0 rounded-lg bg-[var(--drift-ui-raised)] px-3 py-2 text-xs text-[var(--drift-ui-danger)]">{saveError}</p>}
    </SettingsPage>
  );
}
