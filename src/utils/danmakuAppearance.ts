import type { AppearanceConfig } from "../types/config";
import type { DisplayMessageItem } from "../types/danmaku";

const SYSTEM_FONT = 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

export function danmakuFontFamily(family = "system") {
  return !family || family === "system" ? SYSTEM_FONT : `${JSON.stringify(family)}, ${SYSTEM_FONT}`;
}

export function danmakuColor(value: string | undefined, fallback = "#ffffff") {
  return value && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : fallback;
}

export function verticalBackground(appearance: AppearanceConfig) {
  const alpha = Math.round(appearance.verticalBackgroundOpacity * 255).toString(16).padStart(2, "0");
  return danmakuColor(appearance.verticalBackgroundColor, "#08121f") + alpha;
}

export function danmakuStyle(appearance: AppearanceConfig) {
  return {
    "--danmaku-font-family": danmakuFontFamily(appearance.fontFamily),
    "--danmaku-text-color": danmakuColor(appearance.color),
    "--danmaku-self-color": danmakuColor(appearance.selfColor, "#80e5da"),
    "--danmaku-vertical-background": verticalBackground(appearance),
    "--danmaku-vertical-radius": `${appearance.verticalRadius}px`,
  };
}

export function messageHighlightStyle({ highlight, textColor }: Pick<DisplayMessageItem, "highlight" | "textColor">) {
  if (!highlight && !textColor) return undefined;
  return {
    ...(textColor && { "--danmaku-text-color": danmakuColor(textColor) }),
    "--danmaku-highlight": highlight?.color,
    "--danmaku-follow": highlight?.followColor,
    "--danmaku-accent": highlight?.followColor ?? highlight?.color,
  };
}
