import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { mockScenes } from "../data/mockDanmaku";
import type { LiveMessage } from "../types/danmaku";
import { useMockDanmaku } from "./useMockDanmaku";

afterEach(() => { vi.useRealTimers(); });

test("运行中调速保留零头，纯文字场景调速和爆发都不生成表情", () => {
  vi.useFakeTimers();
  const events: LiveMessage[] = [];
  const { result } = renderHook(() => useMockDanmaku(true, batch => events.push(...batch), vi.fn()));
  const pure = mockScenes.find(item => item.scene === "纯文字")!;
  act(() => {
    result.current.setMockSettings(pure);
    result.current.handleMockRateChange(1);
    result.current.startMockDanmaku();
  });
  act(() => vi.advanceTimersByTime(500));
  expect(events).toHaveLength(0);
  act(() => result.current.handleMockRateChange(2));
  act(() => vi.advanceTimersByTime(250));
  expect(events).toHaveLength(1);
  const random = vi.spyOn(Math, "random").mockReturnValue(0.99);
  try {
    act(() => result.current.triggerMockBurst());
    expect(events).toHaveLength(81);
    expect(events.every(item => item.kind === "danmaku" && !item.segments)).toBe(true);
  } finally {
    random.mockRestore();
  }
});

test("爆发遵循自定义权重，权重清零后停止运行且不能继续爆发", () => {
  vi.useFakeTimers();
  const accept = vi.fn();
  const { result } = renderHook(() => useMockDanmaku(true, accept, vi.fn()));
  const weights = { gift: .5, super_chat: 0, guard: 0, danmaku: 0 };
  const settings = { scene: "自定义", duration: 0, rate: 200, weights };
  act(() => result.current.setMockSettings(settings));
  act(() => {
    result.current.startMockDanmaku();
    result.current.triggerMockBurst();
  });
  expect(accept.mock.calls[0][0]).toHaveLength(80);
  expect(accept.mock.calls[0][0].every((item: LiveMessage) => item.kind === "gift")).toBe(true);
  act(() => result.current.setMockSettings({ ...settings, weights: { ...weights, gift: 0 } }));
  act(() => {
    result.current.triggerMockBurst();
    result.current.startMockDanmaku();
    vi.advanceTimersByTime(1000);
  });
  expect(result.current.mock).toMatchObject({ active: false, totalGenerated: 80 });
  expect(accept).toHaveBeenCalledOnce();
});

test("定时模拟只生成指定权重的消息，到时停止", () => {
  vi.useFakeTimers();
  const events: LiveMessage[] = [];
  const { result } = renderHook(() => useMockDanmaku(true, batch => events.push(...batch), vi.fn()));
  act(() => result.current.setMockSettings({
    scene: "自定义", duration: 30, rate: 5,
    weights: { gift: 1, super_chat: 0, guard: 0, danmaku: 0 },
  }));
  act(() => result.current.startMockDanmaku());
  act(() => vi.advanceTimersByTime(35_000));
  expect(events).toHaveLength(150);
  expect(events.every(item => item.kind === "gift" && item.giftName)).toBe(true);
  expect(result.current.mock).toMatchObject({ active: false, elapsed: 30, totalGenerated: 150 });
});

test("切换到真实信号自动停用模拟，过时的手动回调也无法插入弹幕", () => {
  vi.useFakeTimers();
  const accept = vi.fn();
  const clear = vi.fn();
  const clearDisplay = vi.fn();
  const { result, rerender } = renderHook((enabled: boolean) => useMockDanmaku(enabled, accept, clear, clearDisplay), { initialProps: true });
  const prior = result.current;
  act(() => prior.simulateMessage({ kind: "super_chat", user: "甲", price: 99, text: "生日快乐", duration: 0 }));
  expect(accept).toHaveBeenLastCalledWith([expect.objectContaining({ superChatPrice: 99, text: "生日快乐" })]);
  act(() => prior.startMockDanmaku());
  rerender(false);
  expect(clear).toHaveBeenCalledOnce();
  expect(result.current.mock.active).toBe(false);
  act(() => {
    prior.clearMockDanmaku();
    prior.startMockDanmaku();
    prior.triggerMockBurst();
    prior.simulateMessage({ kind: "guard", user: "乙", level: 1 });
    vi.advanceTimersByTime(1500);
  });
  expect(clearDisplay).not.toHaveBeenCalled();
  expect(clear).toHaveBeenCalledOnce();
  expect(accept).toHaveBeenCalledOnce();
});
