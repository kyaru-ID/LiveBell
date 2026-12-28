import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { DanmakuMessageContent } from "./DanmakuMessageContent";

test("表情前后的高亮范围按消息原文字段定位", () => {
  render(<DanmakuMessageContent showEmotes showUsername={false} item={{
    id: "1", kind: "danmaku", text: "你[笑]好呀",
    highlight: { ranges: [{ start: 0, end: 5, color: "#43aabb" }] },
    segments: [
      { type: "text", text: "你" },
      { type: "emote", text: "[笑]", url: "https://example.test/smile.png" },
      { type: "text", text: "好呀" },
    ],
  }} />);
  expect(screen.getByText("你")).toHaveClass("danmaku-keyword");
  expect(screen.getByText("好")).toHaveStyle({ color: "#43aabb" });
  expect(screen.getByText("呀")).not.toHaveClass("danmaku-keyword");
  fireEvent.error(screen.getByAltText("[笑]"));
  expect(screen.getByText("[笑]")).toHaveClass("danmaku-keyword");
});

test("礼物图片失败仍能读到礼物名和数量", () => {
  const { container } = render(<DanmakuMessageContent item={{
    id: "gift", kind: "gift", text: "送出小花 × 2", giftIcon: "https://example.test/flower.png",
  }} showEmotes showUsername={false} />);
  fireEvent.error(container.querySelector(".danmaku-gift-icon")!);
  expect(container.querySelector(".danmaku-gift-icon")).toBeNull();
  expect(screen.getByText("送出小花 × 2")).toBeVisible();
});

test("renders a fan medal source before the username", () => {
  render(
    <DanmakuMessageContent
      item={{
        id: "1",
        kind: "danmaku",
        sourceLabel: "补给箱",
        sourceColorIndex: 2,
        user: "观众",
        text: "内容",
      }}
      showEmotes
      showUsername
    />,
  );

  const content = screen.getByText("内容").closest(".danmaku-content");
  expect(content?.textContent).toBe("补给箱观众: 内容");
  expect(screen.getByText("补给箱")).toHaveClass("danmaku-room-source");
  expect(screen.getByText("补给箱")).toHaveAttribute(
    "data-source-color",
    "2",
  );
});

test("renders no source placeholder when the label is absent", () => {
  render(
    <DanmakuMessageContent
      item={{ id: "1", kind: "danmaku", user: "观众", text: "内容" }}
      showEmotes
      showUsername
    />,
  );

  expect(document.querySelector(".danmaku-room-source")).toBeNull();
});

test("renders the same source label first for super chats", () => {
  render(
    <DanmakuMessageContent
      item={{
        id: "1",
        kind: "super_chat",
        sourceLabel: "补给箱",
        user: "观众",
        text: "内容",
        superChatPrice: 30,
      }}
      showEmotes
      showUsername
    />,
  );

  expect(
    screen.getByText("内容").closest(".danmaku-super-chat-content")?.textContent,
  ).toBe("补给箱SC ¥30观众: 内容");
});
