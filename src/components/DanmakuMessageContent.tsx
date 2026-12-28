import { useState, type ReactNode } from "react";
import type {
  DisplayMessageItem,
  HighlightRange,
  LiveMessageSegment,
} from "../types/danmaku";
import "../styles/danmaku-appearance.css";

function markedText(text: string, marks?: HighlightRange[], offset = 0) {
  if (!marks?.length) return text;
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const range of marks) {
    if (range.end <= offset) continue;
    if (range.start >= offset + text.length) break;
    const start = Math.max(0, range.start - offset);
    const end = Math.min(text.length, range.end - offset);
    if (cursor < start) parts.push(text.slice(cursor, start));
    parts.push(<span className="danmaku-keyword" key={start} style={{ color: range.color }}>{text.slice(start, end)}</span>);
    cursor = end;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

type Props = {
  item: DisplayMessageItem;
  showEmotes: boolean;
  showUsername: boolean;
};

export function DanmakuMessageContent({
  item,
  showEmotes,
  showUsername,
}: Props) {
  const hasVisibleSegments =
    showEmotes && item.segments && item.segments.length > 0;
  const shouldShowUsername = showUsername || item.followedUser === true;
  let offset = 0;
  const marks = item.highlight?.ranges;

  if (item.kind === "super_chat") {
    return (
      <span className="danmaku-super-chat-content">
        <SourceLabel
          colorIndex={item.sourceColorIndex}
          label={item.sourceLabel}
        />
        <span className="danmaku-super-chat-badge">
          {item.superChatPrice ? `SC ¥${item.superChatPrice}` : "SC"}
        </span>
        {shouldShowUsername && item.user ? (
          <span className="danmaku-user-prefix">{item.user}: </span>
        ) : null}
        <span className="danmaku-super-chat-text">{item.text}</span>
      </span>
    );
  }

  return (
    <span className="danmaku-content" data-guard={item.kind === "guard" ? item.guardLevel : undefined}>
      <SourceLabel
        colorIndex={item.sourceColorIndex}
        label={item.sourceLabel}
      />
      {shouldShowUsername && item.user ? (
        <span className="danmaku-user-prefix">{item.user}: </span>
      ) : null}
      {item.kind === "gift" && item.giftIcon && (
        <GiftIcon key={item.giftIcon} src={item.giftIcon} />
      )}
      {hasVisibleSegments ? (
        item.segments?.map((segment, index) => {
          const start = offset;
          offset += segment.text.length;
          return <DanmakuSegment segment={segment} key={`${item.id}-${index}`} marks={marks} offset={start} />;
        })
      ) : (
        <span className="danmaku-text-segment">
          {markedText(stripRenderedUserPrefix(item, shouldShowUsername), marks)}
        </span>
      )}
    </span>
  );
}

function GiftIcon({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return <img className="danmaku-gift-icon" alt="" referrerPolicy="no-referrer" draggable={false}
    src={src} onError={() => setFailed(true)} />;
}

function SourceLabel({
  colorIndex,
  label,
}: {
  colorIndex?: number;
  label?: string;
}) {
  return label ? (
    <span
      className="danmaku-room-source"
      data-source-color={colorIndex ?? 0}
    >
      {label}
    </span>
  ) : null;
}

function stripRenderedUserPrefix(
  item: DisplayMessageItem,
  shouldShowUsername: boolean,
) {
  if (
    !shouldShowUsername ||
    !item.user ||
    (item.kind !== "gift" && item.kind !== "guard")
  ) {
    return item.text;
  }

  const prefix = `${item.user} `;
  return item.text.startsWith(prefix)
    ? item.text.slice(prefix.length)
    : item.text;
}

type DanmakuSegmentProps = {
  segment: LiveMessageSegment;
  marks?: HighlightRange[];
  offset: number;
};

function DanmakuSegment({ segment, marks, offset }: DanmakuSegmentProps) {
  const [failed, setFailed] = useState(false);

  if (segment.type !== "emote" || !segment.url || failed) {
    return <span className="danmaku-text-segment">{markedText(segment.text, marks, offset)}</span>;
  }

  return (
    <img
      alt={segment.text}
      className={segment.isRoomEmote ? "danmaku-emote is-room" : "danmaku-emote"}
      draggable={false}
      onError={() => setFailed(true)}
      referrerPolicy="no-referrer"
      src={segment.url}
    />
  );
}
