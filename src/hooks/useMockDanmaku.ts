import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { LiveMessage } from "../types/danmaku";
import {
  generateMockBatch, manualMockMessage, MOCK_BURST_SIZE, mockScenes,
  validMockSettings, weightSum, type ManualMock, type MockSettings,
} from "../data/mockDanmaku";

export type MockState = {
  active: boolean;
  totalGenerated: number;
  elapsed: number;
  settings: MockSettings;
};

export function useMockDanmaku(
  enabled: boolean,
  accept: (messages: LiveMessage[]) => void,
  clear: () => void,
  clearDisplay?: () => void,
) {
  const [mock, setMock] = useState<MockState>({
    active: false, elapsed: 0, settings: mockScenes[0], totalGenerated: 0,
  });
  const started = useRef(0);
  const latest = useRef({ enabled, accept, clear, clearDisplay, mock });
  useLayoutEffect(() => {
    latest.current = { enabled, accept, clear, clearDisplay, mock };
  });

  // 模拟消息只走前端显示管线，切换到真实信号前清掉模拟队列、历史和统计。
  useLayoutEffect(() => {
    if (!enabled && (mock.active || mock.totalGenerated > 0)) {
      latest.current.clear();
      setMock(current => ({ ...current, active: false, elapsed: 0, totalGenerated: 0 }));
    }
  }, [enabled, mock.active, mock.totalGenerated]);

  function startMockDanmaku() {
    if (!latest.current.enabled || latest.current.mock.active) return;
    started.current = performance.now();
    setMock(current => weightSum(current.settings.weights) ? { ...current, active: true, elapsed: 0 } : current);
  }

  function clearMockDanmaku() {
    if (latest.current.enabled) latest.current.clearDisplay?.();
  }

  function stopMockDanmaku() {
    setMock(current => ({ ...current, active: false }));
  }

  function setMockSettings(settings: MockSettings) {
    if (!latest.current.enabled || !validMockSettings(settings)) return;
    setMock(current => ({ ...current, settings, active: current.active && weightSum(settings.weights) > 0 }));
  }

  function handleMockRateChange(rate: number) {
    if (!latest.current.enabled) return;
    setMock(current => {
      const settings = { ...current.settings, rate, scene: "自定义" };
      return validMockSettings(settings) ? { ...current, settings } : current;
    });
  }

  function inject(batch: LiveMessage[]) {
    if (!latest.current.enabled || !batch.length) return;
    latest.current.accept(batch);
    setMock(current => ({ ...current, totalGenerated: current.totalGenerated + batch.length }));
  }

  function simulateMessage(input: ManualMock) {
    const message = manualMockMessage(input);
    if (message) inject([message]);
  }

  function triggerMockBurst() {
    if (latest.current.enabled) inject(generateMockBatch(MOCK_BURST_SIZE, latest.current.mock.settings));
  }

  useEffect(() => {
    if (!mock.active || !enabled) return;
    let previous = started.current;
    let credit = 0;
    // 以毫秒累计发送额度，限制卡顿后的追补量，避免一次向界面灌入过多数据。
    const timer = window.setInterval(() => {
      if (!latest.current.enabled || !latest.current.mock.active) return;
      // 运行中换场景或调速时，沿用已有计时和不足一条的发送额度。
      const { settings } = latest.current.mock;
      const deadline = settings.duration ? started.current + settings.duration * 1000 : Infinity;
      const now = Math.min(performance.now(), deadline);
      credit += Math.max(0, Math.min(now - previous, 250)) * settings.rate;
      previous = now;
      const count = Math.floor(credit / 1000);
      credit %= 1000;
      if (count) inject(generateMockBatch(count, settings));
      const elapsed = Math.max(0, Math.floor((now - started.current) / 1000));
      const expired = now >= deadline;
      if (expired) window.clearInterval(timer);
      setMock(current => current.elapsed === elapsed && !expired
        ? current : { ...current, elapsed, active: current.active && !expired });
    }, 50);
    return () => window.clearInterval(timer);
  }, [enabled, mock.active]);

  return { mock, clearMockDanmaku, stopMockDanmaku, startMockDanmaku, handleMockRateChange, setMockSettings, simulateMessage, triggerMockBurst };
}
