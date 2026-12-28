import { useState, type CSSProperties } from "react";
import { ArrowLeft } from "lucide-react";
import type { AppConfig, AppearanceConfig, FilterRule } from "../../types/config";
import type { DisplayMessageItem, LiveMessage } from "../../types/danmaku";
import { danmakuStyle, messageHighlightStyle } from "../../utils/danmakuAppearance";
import { isMessageTypeVisible } from "../../utils/danmakuRuntime";
import { ruleColor, testFilterConfig } from "../../utils/filterRules";
import { DanmakuMessageContent } from "../DanmakuMessageContent";
import { Button, Input, Select } from "../ui";
import { SettingsSection } from "./settings-ui";

type Sample = {
  text: string;
  user: string;
  uid: string;
  medal: "yes" | "no" | "unknown";
  lottery: boolean;
};
const first: Sample = { text: "大家晚上好", user: "小鱼", uid: "", medal: "no", lottery: false };

function FilterPreview({ item, appearance }: { item: DisplayMessageItem; appearance: AppearanceConfig }) {
  const vertical = appearance.messageFlow === "vertical";
  return (
    <div className="rounded-lg bg-slate-800 p-3">
      <div className={`filter-sample${item.highlighted ? " is-highlighted" : ""}${item.followedUser ? " is-followed" : ""}${vertical ? " is-vertical" : ""}`}
        style={{ ...danmakuStyle(appearance), ...messageHighlightStyle(item), fontSize: appearance.fontSize,
          fontWeight: vertical ? 400 : 650, opacity: appearance.opacity } as CSSProperties}>
        <DanmakuMessageContent item={item} showEmotes={false} showUsername={appearance.showUsername || vertical} />
      </div>
    </div>
  );
}

export function HighlightPreview({ rule, appearance }: {
  rule: Pick<FilterRule, "target" | "operator" | "value" | "highlightColor">;
  appearance: AppearanceConfig;
}) {
  const color = ruleColor(rule);
  const followed = rule.target === "senderUid";
  const keyword = rule.target === "text";
  const sample = rule.operator === "regex" ? "" : Array.from(rule.value.trim()).slice(0, 12).join("");
  const word = sample || "晚霞";
  const prefix = rule.operator === "startsWith" || rule.operator === "equals" ? "" : "今天的";
  const suffix = rule.operator === "endsWith" || rule.operator === "equals" ? "" : "好漂亮！";
  const item: DisplayMessageItem = {
    id: "preview", kind: "danmaku", user: rule.target === "user" && sample ? sample : "小满",
    text: keyword ? prefix + word + suffix : "来啦，刚好赶上",
    followedUser: followed, highlighted: !followed,
    highlight: followed ? { followColor: color } : { color, ranges: keyword
      ? [{ start: prefix.length, end: prefix.length + word.length, color }] : undefined },
  };
  return (
    <div role="img" aria-label="高亮效果预览" className="col-span-full min-w-0">
      <FilterPreview item={item} appearance={appearance} />
    </div>
  );
}

export function FilterRuleTester({ config, onBack }: { config: AppConfig; onBack: () => void }) {
  const [sample, setSample] = useState(first);
  const uid = sample.uid.trim();
  const invalid = uid !== "" && (!/^[1-9]\d*$/.test(uid) || !Number.isSafeInteger(Number(uid)));
  const message: LiveMessage = {
    id: "preview", kind: "danmaku", text: sample.text, user: sample.user,
    senderUid: uid ? Number(uid) : undefined, currentRoomFanMedal: sample.medal, isLottery: sample.lottery,
  };
  const enabled = isMessageTypeVisible(message, config);
  const result = invalid || !enabled ? null : testFilterConfig(message, config.filter);
  const decision = result?.decision;
  const hits = result?.hits;
  const effects = [decision?.highlighted && "关键词或用户高亮", decision?.followedUser && "关注高亮"].filter(Boolean);
  const { appearance } = config;
  const follow = config.filter.rules.find(rule => rule.enabled && rule.target === "senderUid" && rule.action === "highlight");
  const hide = config.filter.rules.find(rule => rule.enabled && rule.target === "text" && rule.action === "hide" && rule.operator !== "regex");
  const word = hide?.value.trim() || config.filter.blockedWords.find(value => value.trim())?.trim();

  return (
    <div className="grid min-w-0 grid-cols-1 gap-3 text-xs">
      <SettingsSection title="规则测试" description="按已保存规则离线模拟，不发送消息，不计入历史或统计。"
        actions={<Button variant="ghost" onClick={onBack}><ArrowLeft size={14} />返回列表</Button>}>
        <div className="grid min-w-0 grid-cols-1 gap-3 p-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[var(--drift-ui-muted)]">示例</span>
            <Button size="sm" onClick={() => setSample({ ...first, medal: "yes" })}>普通聊天</Button>
            <Button size="sm" onClick={() => setSample({ ...first, text: "参与抽奖", lottery: true })}>参与抽奖</Button>
            {follow && word && <Button size="sm" onClick={() => setSample({ ...first, text: word, uid: follow.value.trim() })}>规则冲突</Button>}
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setSample({ ...first, text: "", user: "" })}>重置</Button>
          </div>
          <label className="grid min-w-0 gap-1.5">弹幕内容
            <Input maxLength={500} value={sample.text} onChange={event => setSample({ ...sample, text: event.currentTarget.value })} />
          </label>
          <div className="grid grid-cols-2 gap-3 max-[519px]:grid-cols-1">
            <label className="grid min-w-0 gap-1.5">用户名
              <Input maxLength={100} value={sample.user} placeholder="选填" onChange={event => setSample({ ...sample, user: event.currentTarget.value })} />
            </label>
            <label className="grid min-w-0 gap-1.5">用户 UID
              <Input inputMode="numeric" aria-invalid={invalid} value={sample.uid} placeholder="选填" onChange={event => setSample({ ...sample, uid: event.currentTarget.value })} />
            </label>
            <label className="grid min-w-0 gap-1.5">本房粉丝牌
              <Select aria-label="本房粉丝牌" value={sample.medal} onChange={event => setSample({ ...sample, medal: event.currentTarget.value as Sample["medal"] })}>
                <option value="no">未佩戴</option><option value="yes">已佩戴</option><option value="unknown">未知</option>
              </Select>
            </label>
            <label className="grid min-w-0 gap-1.5">消息类型
              <Select aria-label="消息类型" value={sample.lottery ? "lottery" : "normal"}
                onChange={event => setSample({ ...sample, lottery: event.currentTarget.value === "lottery" })}>
                <option value="normal">普通弹幕</option><option value="lottery">抽奖弹幕</option>
              </Select>
            </label>
          </div>
          {invalid && <span role="alert" className="text-[var(--drift-ui-danger)]">请输入有效的正整数 UID，或留空。</span>}
        </div>
      </SettingsSection>
      {!invalid && !enabled && <p role="status">已屏蔽，显示设置已关闭{sample.lottery ? "抽奖弹幕" : "普通弹幕"}。</p>}
      {hits && decision && <SettingsSection title="测试结果" description="按已启用规则判断，不读取或改变直播间的暂停状态。">
        <div className="grid min-w-0 grid-cols-1 gap-2 p-3">
          <div role="status" className="flex flex-wrap items-center justify-between gap-2">
            <strong className={decision.visible ? "text-[var(--drift-ui-signal-text)]" : "text-[var(--drift-ui-danger)]"}>
              {decision.visible ? effects.join(" + ") || "正常显示" : "已屏蔽"}
            </strong>
            <span>命中 {hits.rules.length + hits.blockedWords.length} 条</span>
          </div>
          {decision.visible && <FilterPreview item={{ ...message, ...decision }} appearance={appearance} />}
          {!decision.visible && hits.rules.some(rule => rule.action === "highlight") && (
            <span className="text-[var(--drift-ui-warning)]">屏蔽优先，本条弹幕不会显示或高亮。</span>
          )}
          {decision.pauseFanMedalRuleIds.length > 0 && <span>粉丝牌状态未知，本次测试跳过粉丝牌规则。</span>}
          {hits.blockedWords.map((word, index) => <div key={index} className="[overflow-wrap:anywhere]">屏蔽 · 旧版屏蔽词「{word}」</div>)}
          {hits.rules.map(rule => (
            <div key={rule.id} className="grid gap-1 border-t border-drift-line pt-2 [overflow-wrap:anywhere]">
              {rule.action === "hide" ? "隐藏" : rule.target === "senderUid" ? "关注高亮" : "高亮"} · {rule.name || rule.value}
            </div>
          ))}
        </div>
      </SettingsSection>}
    </div>
  );
}
