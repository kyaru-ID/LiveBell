import { useState } from "react";
import {
  MOCK_KINDS, MOCK_MAX_RATE, MOCK_MAX_WEIGHT, MOCK_SC_DURATIONS, mockScenes, mockGifts,
  mockGuards, randomMockName, randomMockText, superChatColorForPrice, weightSum,
  type MockSettings, type ManualMock,
} from "../data/mockDanmaku";
import type { LiveMessageKind } from "../types/danmaku";
import { Button } from "./ui";
import "../styles/mock-controls.css";

const labels = { danmaku: "弹幕", gift: "礼物", super_chat: "SC", guard: "上舰" };
const colors = { danmaku: "#1598a2", gift: "#e8993d", super_chat: "#eb6784", guard: "#916cd7" };

export function MockNumber({ label, value, rate = false, onChange }: {
  label: string;
  value: number;
  rate?: boolean;
  onChange: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string>();
  const min = rate ? 1 : 0;
  const max = rate ? MOCK_MAX_RATE : MOCK_MAX_WEIGHT;
  return <input type="number" min={min} max={max} step={rate ? 1 : "any"} aria-label={label}
    value={draft ?? value} onBlur={() => setDraft(undefined)} onChange={event => {
      // 清空后重新输入小数时，保留未完成的输入，避免把运行中的配比暂时改成零。
      const next = event.currentTarget.valueAsNumber;
      setDraft(event.currentTarget.value);
      if (Number.isFinite(next)) onChange(Math.max(min, Math.min(max, rate ? Math.round(next) : next)));
    }} />;
}

export function MockScenarios({ settings, onChange }: {
  settings: MockSettings;
  onChange: (next: MockSettings) => void;
}) {
  const { scene, duration, weights } = settings;
  const sum = weightSum(weights);
  return <div className="mock-controls">
    <div className="grid grid-cols-2 gap-2">
      <label>模拟场景
        <select value={scene} onChange={event => {
          const name = event.currentTarget.value;
          const selected = mockScenes.find(item => item.scene === name);
          onChange(selected ? { ...selected, duration } : { ...settings, scene: name });
        }}>
          {mockScenes.map(item => <option key={item.scene}>{item.scene}</option>)}
          <option>自定义</option>
        </select>
      </label>
      <label>模拟时长
        <select value={duration} onChange={event => onChange({ ...settings, duration: Number(event.currentTarget.value) })}>
          <option value={0}>不限时</option><option value={30}>30 秒</option>
          <option value={60}>1 分钟</option><option value={300}>5 分钟</option>
        </select>
      </label>
    </div>
    <div className="flex items-center justify-between">
      消息权重
      <label className="mock-inline"><input type="checkbox" checked={!!settings.textOnly}
        onChange={event => onChange({ ...settings, scene: "自定义", textOnly: event.currentTarget.checked })} />
        弹幕不含表情
      </label>
    </div>
    <div className="grid grid-cols-4 gap-1">
      {MOCK_KINDS.map(kind => {
        const share = sum ? 100 * weights[kind] / sum : 0;
        return <label key={kind}>
          <span><i className="mock-dot" style={{ background: colors[kind] }} />{labels[kind]}</span>
          <MockNumber label={`${labels[kind]}权重`} value={weights[kind]} onChange={value =>
            onChange({ ...settings, scene: "自定义", weights: { ...weights, [kind]: value } })} />
          <small>{share > 0 && share < .1 ? "<0.1" : Number(share.toFixed(1))}%</small>
        </label>;
      })}
    </div>
    {sum ? <div className="flex h-1.5 overflow-hidden rounded-full" aria-hidden>
      {MOCK_KINDS.map(kind => <span key={kind}
        style={{ width: `${100 * weights[kind] / sum}%`, background: colors[kind] }} />)}
    </div> : <span role="alert">至少一项权重需大于 0</span>}
  </div>;
}

export function ManualSimulation({ onManual }: { onManual: (input: ManualMock) => void }) {
  const [kind, setKind] = useState<LiveMessageKind>("danmaku");
  const [nickname, setNickname] = useState("");
  const [text, setText] = useState("大家晚上好");
  const [color, setColor] = useState("#ffffff");
  const [message, setMessage] = useState("感谢分享，直播辛苦了！");
  const [query, setQuery] = useState("");
  const [giftId, setGiftId] = useState(mockGifts[0].giftId);
  const [level, setLevel] = useState<1 | 2 | 3>(3);
  const [count, setCount] = useState("1");
  const [price, setPrice] = useState("30");
  const [duration, setDuration] = useState(0);
  const [last, setLast] = useState<ManualMock>();
  const validAmount = (value: string, limit: number) => Number.isInteger(+value) && +value >= 1 && +value <= limit;
  const visible = mockGifts.filter(gift => gift.giftName.toLowerCase().includes(query.trim().toLowerCase()));
  const selectedGift = visible.find(gift => gift.giftId === giftId) ?? visible[0];
  const valid = {
    danmaku: !!text.trim(),
    super_chat: !!message.trim() && validAmount(price, 999999),
    gift: !!selectedGift && validAmount(count, 9999),
    guard: true,
  }[kind];

  function simulate() {
    // 重复上次应使用第一次模拟时生成的昵称。
    const user = nickname.trim() || randomMockName();
    const input: ManualMock = kind === "gift" ? { kind, user, count: +count, giftId: selectedGift.giftId }
      : kind === "guard" ? { kind, user, level }
      : kind === "super_chat" ? { kind, user, text: message, price: +price, duration }
      : { kind, user, text, color };
    onManual(input);
    setLast(input);
  }

  return <div className="mock-controls">
    <div className="grid grid-cols-4 gap-1">
      {MOCK_KINDS.map(value => <Button key={value} size="sm" aria-pressed={value === kind}
        variant={value === kind ? "primary" : "secondary"} onClick={() => setKind(value)}>{labels[value]}</Button>)}
    </div>
    <div className="flex gap-1">
      <input aria-label="模拟昵称" placeholder="随机昵称" maxLength={40} value={nickname}
        onChange={event => setNickname(event.currentTarget.value)} />
      <Button size="sm" onClick={() => setNickname(randomMockName())}>随机昵称</Button>
    </div>
    {kind === "danmaku" && <>
      <div className="flex items-center justify-between">
        弹幕内容
        <label className="mock-inline">文字颜色<input type="color" value={color} onChange={event => setColor(event.currentTarget.value)} /></label>
      </div>
      <textarea aria-label="模拟内容" rows={2} value={text} maxLength={240} onChange={event => setText(event.currentTarget.value)} />
      <div className="grid grid-cols-4 gap-1">
        {(["短句", "中句", "超长", "表情"] as const).map(type =>
          <Button key={type} size="sm" onClick={() => setText(randomMockText(type))}>{type}</Button>)}
      </div>
      <div className="mock-preview" style={{ color }}>{nickname.trim() || "随机昵称"}：{text}</div>
    </>}
    {kind === "super_chat" && <>
    <div className="grid grid-cols-2 gap-2">
      <label>金额（元）<input type="number" min={1} max={999999} value={price} onChange={event => setPrice(event.currentTarget.value)} /></label>
      <label title="仅用于模拟 SC 消息时长，不影响滚动速度">SC 时长<select value={duration} onChange={event => setDuration(Number(event.currentTarget.value))}>
        {MOCK_SC_DURATIONS.map(value => <option key={value} value={value}>{value ? `${value} 秒` : "自动"}</option>)}
      </select></label>
    </div>
    <div className="grid grid-cols-3 gap-1">
      {[30, 50, 100, 500, 1000, 2000].map(value => <Button key={value} size="sm" aria-pressed={+price === value}
        onClick={() => setPrice(String(value))}>¥{value}</Button>)}
    </div>
    <textarea aria-label="SC 留言" rows={2} value={message} maxLength={120} onChange={event => setMessage(event.currentTarget.value)} />
    {validAmount(price, 999999) ? <div className="mock-preview" style={{ background: superChatColorForPrice(+price),
      color: +price < 30 || (+price >= 100 && +price < 1000) ? "#172535" : "white" }}>
      <b>¥{price}</b> {nickname.trim() || "随机昵称"}：{message}
    </div> : <span role="alert">金额需为 1 至 999999 的整数</span>}
    </>}
    {kind === "gift" && <>
    <div className="flex gap-1">
      <input type="search" aria-label="搜索礼物" placeholder="搜索礼物" value={query} onChange={event => setQuery(event.currentTarget.value)} />
      <Button size="sm" onClick={() => {
        const choices = mockGifts.filter(gift => gift !== selectedGift);
        setQuery("");
        setGiftId(choices[Math.floor(Math.random() * choices.length)].giftId);
      }}>随机礼物</Button>
    </div>
    <div className="grid grid-cols-2 gap-2">
      <label>礼物名称<select disabled={!selectedGift} value={selectedGift?.giftId ?? ""} onChange={event => setGiftId(Number(event.currentTarget.value))}>
        {visible.map(gift => <option key={gift.giftId} value={gift.giftId}>{gift.giftName}</option>)}
      </select></label>
      <label>数量<input type="number" min={1} max={9999} value={count} onChange={event => setCount(event.currentTarget.value)} /></label>
    </div>
    {!selectedGift && <span role="alert">没有匹配的礼物</span>}
    {!validAmount(count, 9999) && <span role="alert">数量需为 1 至 9999 的整数</span>}
    <div className="grid grid-cols-5 gap-1">
      {[1, 10, 66, 99, 520].map(value => <Button key={value} size="sm" aria-pressed={+count === value}
        onClick={() => setCount(String(value))}>×{value}</Button>)}
    </div>
    </>}
    {kind === "guard" && <div className="grid grid-cols-3 gap-1">
      {mockGuards.map(guard => <Button key={guard.level} size="sm" aria-pressed={level === guard.level}
        variant={level === guard.level ? "primary" : "secondary"} onClick={() => setLevel(guard.level)}>{guard.name}</Button>)}
    </div>}
    <div className="grid grid-cols-2 gap-2">
      <Button size="sm" disabled={!last} onClick={() => last && onManual(last)}>重复上次</Button>
      <Button size="sm" variant="primary" disabled={!valid} onClick={simulate}>模拟{labels[kind]}</Button>
    </div>
    <span className="text-[var(--drift-ui-muted)]">仅在本地显示，不发送到直播间。</span>
  </div>;
}
