import type { CSSProperties, RefCallback } from "react";
import type { DanmakuItem } from "../types/danmaku";
import { messageHighlightStyle } from "../utils/danmakuAppearance";
import { TRACK_HEIGHT } from "../utils/danmakuRuntime";
import { resolveUsernameColor } from "../utils/usernameColor";
import { DanmakuMessageContent } from "./DanmakuMessageContent";

export type DanmakuStart = (id: string, width: number, height: number, elapsed?: number) => void;

type DanmakuTrackProps = {
  onStart?: DanmakuStart;
  observe?: RefCallback<HTMLElement>;
  item: DanmakuItem;
  onDone?: (itemId: string) => void;
  showEmotes: boolean;
  showUsername: boolean;
  trackCount: number;
};

export function DanmakuTrack({
  item,
  onDone,
  onStart,
  observe,
  showEmotes,
  showUsername,
  trackCount,
}: DanmakuTrackProps) {
  const track = item.track % trackCount;
  const isSuperChat = item.kind === "super_chat";
  const superChatColor = item.superChatColor ?? "#F5A962";
  const className = [
    "danmaku",
    `danmaku-${item.kind}`,
    item.followedUser ? "is-followed" : "",
    item.highlighted ? "is-highlighted" : "",
    item.isSelf ? "is-self" : "",
    item.isVideo ? "is-video" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const style = {
    top: `${track * TRACK_HEIGHT + 16}px`,
    animationDuration: `${item.duration}s`,
    animationDelay: `${item.delay}s`,
    "--username-color": resolveUsernameColor(item),
    ...messageHighlightStyle(item),
    ...(isSuperChat ? { "--super-chat-color": superChatColor } : {}),
  } as CSSProperties;

  return (
    <div
      ref={observe}
      className={className}
      data-render-id={item.id}
      onAnimationStart={event => {
        if (event.animationName === "drift-across" && event.target === event.currentTarget) {
          const node = event.currentTarget;
          onStart?.(item.id, node.offsetWidth, node.offsetHeight, event.elapsedTime);
        }
      }}
      onAnimationEnd={(event) => {
        if (event.animationName === "drift-across") {
          onDone?.(item.id);
        }
      }}
      style={style}
    >
      <DanmakuMessageContent
        item={item}
        showEmotes={showEmotes}
        showUsername={showUsername}
      />
    </div>
  );
}
