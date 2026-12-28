import { useCallback, useRef, useState } from "react";
import type { DanmakuItem } from "../types/danmaku";
import { DanmakuTrack, type DanmakuStart } from "./DanmakuTrack";

type DanmakuOverlayProps = {
  items: DanmakuItem[];
  onItemStart?: DanmakuStart;
  onItemDone?: (itemId: string) => void;
  showEmotes: boolean;
  trackCount: number;
  showUsername: boolean;
  /** 视频暂停时只冻结视频来源的滚动动画。 */
  paused?: boolean;
};

export function DanmakuOverlay({
  items,
  onItemDone,
  onItemStart,
  showEmotes,
  showUsername,
  trackCount,
  paused = false,
}: DanmakuOverlayProps) {
  // 表情加载、字体切换和窗口缩放都会改变 CSS 实际行程。每个窗口只用一个观察器。
  const measured = useRef(onItemStart);
  measured.current = onItemStart;
  const [observer] = useState(() => typeof ResizeObserver === "undefined" ? null :
    new ResizeObserver(entries => {
      if (!measured.current) return;
      function report(node: HTMLElement) {
        const id = node.dataset.renderId;
        if (id) measured.current?.(id, node.offsetWidth, node.offsetHeight);
      }
      const layer = entries.find(entry => entry.target.classList.contains("danmaku-layer"));
      if (layer) layer.target.querySelectorAll<HTMLElement>("[data-render-id]").forEach(report);
      else for (const entry of entries) report(entry.target as HTMLElement);
    }));
  const observe = useCallback((node: HTMLElement | null) => {
    if (!observer || !node) return;
    observer.observe(node);
    return () => observer.unobserve(node);
  }, [observer]);

  return (
    <section
      ref={observe}
      className="danmaku-layer pointer-events-none absolute inset-0"
      data-paused={paused ? "true" : "false"}
      aria-label="LiveBell弹幕预览"
    >
      {items.map((item) => (
        <DanmakuTrack
          item={item}
          key={item.id}
          onDone={onItemDone}
          onStart={onItemStart}
          observe={observe}
          showEmotes={showEmotes}
          showUsername={showUsername}
          trackCount={trackCount}
        />
      ))}
    </section>
  );
}
