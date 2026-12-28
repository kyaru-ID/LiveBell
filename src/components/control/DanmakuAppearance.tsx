import { invoke } from "@tauri-apps/api/core";
import { Check, ChevronDown, Laugh, Pipette, Smile } from "lucide-react";
import { useRef, useState, type CSSProperties } from "react";
import type { AppearanceConfig } from "../../types/config";
import { danmakuColor, danmakuFontFamily, verticalBackground } from "../../utils/danmakuAppearance";
import { Button, Input } from "../ui";
import { SettingsRow } from "./settings-ui";

const PRESETS = [
  ["白色", "#ffffff"], ["浅蓝", "#94dfff"], ["薄荷绿", "#80e5da"],
  ["浅黄", "#ffcd67"], ["淡紫", "#cfbaff"], ["淡粉", "#ff6fbe"],
] as const;

type SelectorProps = { value: string; onChange: (value: string) => void };

export function FontSelector({ value, onChange }: SelectorProps) {
  const [open, setOpen] = useState(false);
  const [fonts, setFonts] = useState<string[]>();
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const label = value === "system" ? "系统默认" : value;

  async function loadFonts() {
    if (loading) return;
    setLoading(true);
    try {
      const names = await invoke<string[]>("list_system_fonts");
      setFonts(Array.isArray(names) ? names : []);
    } catch {
      setFonts([]);
    } finally {
      setLoading(false);
    }
  }

  function close() {
    setOpen(false);
    setQuery("");
    trigger.current?.focus();
  }

  const search = query.trim().toLowerCase();
  const matches = (fonts ?? []).filter(name => name.toLowerCase().includes(search));
  return (
    <div className="border-t border-drift-line" onKeyDown={event => {
      if (open && event.key === "Escape") {
        event.stopPropagation();
        close();
      }
    }}>
      <SettingsRow label="弹幕字体" control={
        <Button ref={trigger} aria-label={`弹幕字体：${label}`} aria-expanded={open}
          className="w-48 justify-between" size="sm"
          onClick={() => {
            if (open) return close();
            setOpen(true);
            if (!fonts) void loadFonts();
          }}>
          <span className="truncate" title={label}>{label}</span>
          <ChevronDown aria-hidden size={14} />
        </Button>
      } />
      {open && (
        <div className="grid gap-2 px-4 pb-3 text-[12px]">
          <Input autoFocus aria-label="搜索本机字体" placeholder="搜索本机字体" value={query}
            onChange={event => setQuery(event.currentTarget.value)} />
          <div className="settings-scroll-list grid max-h-44 min-w-0 grid-cols-1 gap-1 overflow-y-auto" key={query}>
            {["system", ...matches].map(name => (
              <Button key={name} size="sm" variant="ghost" active={name === value}
                aria-pressed={name === value} className="min-w-0 justify-start"
                onClick={() => { onChange(name); close(); }}>
                <span style={{ fontFamily: danmakuFontFamily(name) }} className="truncate">
                  {name === "system" ? "系统默认" : name}
                </span>
                {name === value && <Check size={14} aria-hidden />}
              </Button>
            ))}
          </div>
          {loading ? <span role="status">正在读取本机字体…</span> : fonts?.length === 0 ? (
            <div>未能读取本机字体 <Button size="sm" onClick={loadFonts}>重试</Button></div>
          ) : !matches.length ? <span>没有匹配的字体</span> :
            value !== "system" && !fonts?.includes(value) && <span role="status">本机未找到当前字体，将使用系统默认字体。</span>}
        </div>
      )}
    </div>
  );
}

export function ColorSelector({ label, value, onChange }: SelectorProps & { label: string }) {
  const color = danmakuColor(value);
  const [draft, setDraft] = useState<string | null>(null);
  const invalid = draft !== null && !/^#?[\da-f]{6}$/i.test(draft);
  return (
    <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
      <div className="flex items-center gap-1">
        {PRESETS.map(([name, hex]) => (
          <button key={hex} type="button" title={name} aria-label={`${label} · ${name}`}
            aria-pressed={color === hex} onClick={() => onChange(hex)}
            className="grid size-5 cursor-pointer place-items-center rounded-full border border-black/20"
            style={{ backgroundColor: hex }}>
            {color === hex && <Check size={13} className="text-slate-900" aria-hidden />}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <label style={{ backgroundColor: color }} title="自定义颜色"
          className="relative grid size-6 place-items-center rounded-md border border-black/20 focus-within:ring-2 focus-within:ring-drift-primary">
          <Pipette size={14} className="text-white mix-blend-difference" aria-hidden />
          <input type="color" aria-label={`自定义${label}`} className="absolute inset-0 size-full cursor-pointer opacity-0"
            value={color} onChange={event => onChange(event.currentTarget.value)} />
        </label>
        <div className="w-20">
          <Input inputSize="sm" aria-label={`${label} HEX`} className="font-mono" spellCheck={false}
            value={draft ?? color.toUpperCase()} maxLength={7} invalid={invalid} aria-invalid={invalid}
            onChange={event => {
              const text = event.currentTarget.value.trim();
              setDraft(text);
              if (/^#?[\da-f]{6}$/i.test(text)) onChange(`#${text.replace(/^#/, "").toLowerCase()}`);
            }}
            onBlur={() => setDraft(null)}
            onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} />
        </div>
      </div>
    </div>
  );
}

export function DanmakuPreview({ appearance, showEmotes }: { appearance: AppearanceConfig; showEmotes: boolean }) {
  const vertical = appearance.messageFlow === "vertical";
  return (
    <div className="mx-3 my-2 overflow-hidden rounded-xl bg-linear-to-br from-slate-600 to-slate-900 p-2" aria-label="弹幕效果预览" role="img"
      style={{ "--danmaku-emote-scale": appearance.emoteScale } as CSSProperties}>
      <div className="mb-1 px-3 text-[11px] text-white/75">效果预览</div>
      <div style={vertical ? {
        backgroundColor: verticalBackground(appearance), borderRadius: appearance.verticalRadius, opacity: appearance.opacity,
        border: "1px solid",
        borderColor: appearance.verticalBorder && appearance.verticalBackgroundOpacity > 0 ? "rgba(148, 163, 184, 0.18)" : "transparent",
      } : undefined}>
        <div className="break-words px-3 py-2 leading-snug" style={{
          maskImage: vertical && appearance.verticalTopFade ? "linear-gradient(to bottom, transparent, #000 28px)" : undefined,
          fontFamily: danmakuFontFamily(appearance.fontFamily), fontSize: appearance.fontSize,
          fontWeight: vertical ? 400 : 650, opacity: vertical ? undefined : appearance.opacity,
          color: danmakuColor(appearance.color), textShadow: vertical ? undefined : "0 1px 3px #000",
        }}>
          {(vertical || appearance.showUsername) && <span className="danmaku-user-prefix">看客: </span>}
          今天的直播开始了
          {showEmotes ? <Smile aria-label="默认小表情" className="danmaku-emote ml-1 rounded-full bg-[#ffe27a]" color="#352919" /> : "[微笑]"}
          <div className="mt-1" style={{ color: danmakuColor(appearance.selfColor) }}>
            <span className={vertical ? "block px-2 py-1 outline-1 -outline-offset-2" : "inline-block outline-1 outline-offset-2"}>
              {(vertical || appearance.showUsername) && <span className="danmaku-user-prefix">我: </span>}
              刚好赶上！
              {showEmotes ? <Laugh aria-label="直播间大表情" className="danmaku-emote is-room rounded-full bg-[#a7f3d0]" color="#133c38" /> : "[大笑]"}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
