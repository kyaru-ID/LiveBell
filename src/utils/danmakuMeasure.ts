import type { DisplayMessageItem } from "../types/danmaku";
import type { AppearanceConfig } from "../types/config";
import { danmakuFontFamily } from "./danmakuAppearance";
import { estimateMessageWidth, estimateTextWidth, TRACK_HEIGHT, type TextMeasure } from "./danmakuRuntime";

/** 复用测量画布。切换字体后重新创建，缓存只保留近期使用的字串。 */
export function createDanmakuMeasure(fontFamily: string) {
  const cache = new Map<string, number>();
  const context = typeof CanvasRenderingContext2D === "undefined"
    ? null : document.createElement("canvas").getContext("2d");
  const family = danmakuFontFamily(fontFamily);
  const measure: TextMeasure = (text, size, weight) => {
    if (!context) return estimateTextWidth(text, size);
    const font = `${weight} ${size}px ${family}`;
    const key = font + ":" + text;
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    context.font = font;
    const width = context.measureText(text).width;
    if (cache.size >= 512) cache.delete(cache.keys().next().value!);
    cache.set(key, width);
    return width;
  };

  return (item: DisplayMessageItem, appearance: AppearanceConfig, emotes: boolean) => {
    const { fontSize, emoteScale, showUsername } = appearance;
    const width = estimateMessageWidth(item, fontSize, showUsername, emotes, emoteScale, measure);
    let height = fontSize + (item.kind === "super_chat" ? 10 : 0);
    if (emotes && item.segments?.some(s => s.type === "emote" && s.url && s.isRoomEmote)) {
      height = Math.max(height, Math.min(fontSize * 1.55, 34) * emoteScale);
    }
    return { width: Math.ceil(width), span: Math.ceil(height / TRACK_HEIGHT) };
  };
}
