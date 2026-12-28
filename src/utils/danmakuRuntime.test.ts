import { expect, test } from "vitest";
import type { AppConfig } from "../types/config";
import { DEFAULT_APP_CONFIG } from "../types/config";
import type { LiveMessage } from "../types/danmaku";
import {
  createLiveMotion,
  estimateMessageWidth,
  isMessageTypeVisible,
  nextLiveTrack,
  trackReadyTimes,
} from "./danmakuRuntime";

function config(patch: Partial<AppConfig["messageDisplay"]> = {}): AppConfig {
  return {
    ...DEFAULT_APP_CONFIG,
    messageDisplay: { ...DEFAULT_APP_CONFIG.messageDisplay, ...patch },
  };
}

function danmaku(patch: Partial<LiveMessage> = {}): LiveMessage {
  return {
    id: "message-1",
    kind: "danmaku",
    user: "测试用户",
    text: "正文",
    ...patch,
  };
}

test("shows lottery danmaku by default", () => {
  expect(isMessageTypeVisible(danmaku({ isLottery: true }), config())).toBe(true);
});

test("hides lottery danmaku only when the lottery switch is off", () => {
  expect(
    isMessageTypeVisible(
      danmaku({ isLottery: true }),
      config({ showLottery: false }),
    ),
  ).toBe(false);
});

test("keeps plain danmaku visible when the lottery switch is off", () => {
  expect(isMessageTypeVisible(danmaku(), config({ showLottery: false }))).toBe(
    true,
  );
});

test("keeps plain danmaku hidden when the danmaku switch is off", () => {
  expect(isMessageTypeVisible(danmaku(), config({ showDanmaku: false }))).toBe(
    false,
  );
});

test("keeps default small emotes at text height regardless of emote scale", () => {
  const message = danmaku({
    segments: [
      {
        type: "emote",
        text: "[妙]",
        url: "https://i0.hdslb.com/bfs/live/miao.png",
        width: 60,
        height: 20,
      },
      { type: "text", text: "哈哈哈哈哈哈" },
    ],
  });

  const base = estimateMessageWidth(message, 20, false, true, 1);
  expect(estimateMessageWidth(message, 20, false, true, 2)).toBe(base);
});

test("scales room emote width with the emote scale", () => {
  const message = danmaku({
    segments: [
      {
        type: "emote",
        text: "无辜啾",
        url: "https://i0.hdslb.com/bfs/garb/room.png",
        width: 162,
        height: 54,
        isRoomEmote: true,
      },
    ],
  });

  const base = estimateMessageWidth(message, 20, false, true, 1);
  const scaled = estimateMessageWidth(message, 20, false, true, 2);
  expect(base).toBeGreaterThan(80);
  expect(scaled).toBeCloseTo(base * 2, 5);
});

test("does not apply the lottery switch to other message kinds", () => {
  expect(
    isMessageTypeVisible(
      danmaku({ kind: "gift", isLottery: true }),
      config({ showLottery: false, showGift: true }),
    ),
  ).toBe(true);
});

test("防止普通弹幕从后面追上较慢的 SC，即使入口已留足间距", () => {
  const leader = createLiveMotion(900, 280, 22, 12, 500);
  const follower = createLiveMotion(900, 80, 22, 12);
  const first = {
    track: 0, queuedAt: 0, startedAt: 0, video: false,
    speed: leader.speed, right: leader.startX + 280,
  };
  const { at } = nextLiveTrack([first], 1, follower, 0, 0);
  const tail = (ms: number) => first.right - ms * first.speed / 1000;
  const exitTime = 1000 * first.right / first.speed;
  expect(follower.startX - tail(at)).toBeGreaterThan(120);
  expect(follower.startX - (exitTime - at) * follower.speed / 1000).toBeCloseTo(120);
  expect(nextLiveTrack([first], 2, follower, 0, 0)).toEqual({ track: 1, at: 0 });
});

test("测量昵称、来源和礼物图标，双行大表情同时避开上方与下方的占用轨道", () => {
  const gift = danmaku({ kind: "gift", text: "测试用户 赠送了三朵鲜花" });
  const followed = { ...gift, followedUser: true };
  const width = estimateMessageWidth(followed, 20, false, false, 1);
  expect(width).toBeGreaterThan(estimateMessageWidth(gift, 20, false, false, 1));
  expect(estimateMessageWidth({ ...followed, sourceLabel: "房间", giftIcon: "icon" }, 20, false, false, 1))
    .toBeGreaterThan(width + 20);
  const motion = createLiveMotion(900, width, 20, 10);
  const tracks = trackReadyTimes([{
    track: 1, span: 2, speed: motion.speed, right: motion.startX + width,
    startedAt: 0, queuedAt: 0, video: false,
  }], 5, motion, 0, 2);
  expect(tracks.map(time => time === 0)).toEqual([false, false, false, true, false]);
});
