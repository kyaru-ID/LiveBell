import { invoke } from "@tauri-apps/api/core";
import type { AppConfig, FilterAction, FilterRule } from "../types/config";
import type { HistoryMessage } from "./danmakuHistory";
import { createRuleId } from "./filterRules";

export function canFilterSender(message: HistoryMessage): message is HistoryMessage & { senderUid: number } {
  return !message.isVideo && !!message.sourceRoomId && Number.isSafeInteger(message.senderUid) && (message.senderUid ?? 0) > 0;
}

export async function saveSenderRule(uid: number, action: FilterAction) {
  // 从后端取最新基线，交由现有设置合并逻辑保留其他窗口的改动。
  const baseConfig = await invoke<AppConfig>("load_app_config");
  const { filter } = baseConfig;
  const value = String(uid);
  const matching = filter.rules.filter(rule =>
    rule.target === "senderUid" && rule.operator === "equals" && rule.value.trim() === value);
  if (matching.some(rule => rule.enabled && rule.action !== action)) return "conflict";
  if (matching.some(rule => rule.enabled)) return "exists";

  const existing = matching.find(rule => rule.action === action);
  const rules: FilterRule[] = existing
    ? filter.rules.map(rule => rule === existing ? { ...rule, enabled: true } : rule)
    : [...filter.rules, {
        id: createRuleId(), name: (action === "hide" ? "屏蔽" : "关注") + "用户 · " + value,
        enabled: true, target: "senderUid", operator: "equals", value, action,
      }];
  await invoke("save_app_config", { baseConfig, config: { ...baseConfig, filter: { ...filter, rules } } });
  return existing ? "enabled" : "created";
}
