import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { MockDanmakuPanel } from "./MockDanmakuPanel";
import { mockScenes } from "../data/mockDanmaku";
import { useMockDanmaku } from "../hooks/useMockDanmaku";

function InteractiveMock() {
  const simulation = useMockDanmaku(true, vi.fn(), vi.fn());
  return <MockDanmakuPanel {...simulation.mock} rate={simulation.mock.settings.rate}
    onStart={simulation.startMockDanmaku} onStop={simulation.stopMockDanmaku}
    onSettings={simulation.setMockSettings} onRateChange={simulation.handleMockRateChange}
    onBurst={simulation.triggerMockBurst} />;
}

test("预设、精确速率和权重实时同步，清零权重时不能启动或爆发", async () => {
  const user = userEvent.setup();
  render(<InteractiveMock />);
  const scene = screen.getByLabelText("模拟场景");
  const slider = screen.getByRole("slider", { name: "Mock 弹幕速率" });
  const rate = screen.getByLabelText("每秒条数");
  expect(screen.getByText("0.1%")).toBeVisible();
  await user.selectOptions(screen.getByLabelText("模拟时长"), "60");
  await user.selectOptions(scene, "纯文字");
  expect(screen.getByLabelText("模拟时长")).toHaveValue("60");
  expect(rate).toHaveValue(10);
  expect(slider).toHaveValue("10");
  await user.clear(rate);
  await user.type(rate, "1");
  await user.tab();
  expect(slider).toHaveValue("1");
  expect(scene).toHaveValue("自定义");
  expect(screen.getByLabelText("弹幕不含表情")).toBeChecked();
  fireEvent.change(rate, { target: { value: "999" } });
  fireEvent.blur(rate);
  expect(rate).toHaveValue(200);
  expect(slider).toHaveValue("200");
  fireEvent.change(screen.getByLabelText("弹幕权重"), { target: { value: "0" } });
  expect(screen.getByRole("alert")).toHaveTextContent("至少一项权重需大于 0");
  expect(screen.getByRole("button", { name: "启动 Mock" })).toBeDisabled();
  const burst = screen.getByRole("button", { name: "模拟弹幕爆发" });
  expect(burst).toBeDisabled();
  fireEvent.change(screen.getByLabelText("礼物权重"), { target: { value: ".5" } });
  expect(screen.getByText("100%")).toBeVisible();
  await user.click(burst);
  expect(screen.getByText("已生成 80 条")).toBeVisible();
});

test("选择场景保留时长，单条模拟传递礼物数量、SC 金额和上舰级别", async () => {
  const user = userEvent.setup();
  const onSettings = vi.fn();
  const onManual = vi.fn();
  render(<MockDanmakuPanel active={false} rate={5} totalGenerated={0} onStart={vi.fn()}
    onStop={vi.fn()} onBurst={vi.fn()} onRateChange={vi.fn()} settings={{ ...mockScenes[0], duration: 60 }}
    onSettings={onSettings} onManual={onManual} />);
  await user.selectOptions(screen.getByRole("combobox", { name: "模拟场景" }), "压力测试");
  expect(onSettings).toHaveBeenCalledWith(expect.objectContaining({ rate: 100, duration: 60 }));
  await user.click(screen.getByRole("button", { name: "单条模拟" }));
  await user.click(screen.getByRole("button", { name: "礼物" }));
  fireEvent.change(screen.getByLabelText("数量"), { target: { value: "7" } });
  await user.click(screen.getByRole("button", { name: "模拟礼物" }));
  expect(onManual).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "gift", count: 7 }));
  await user.click(screen.getByRole("button", { name: "SC" }));
  fireEvent.change(screen.getByLabelText("金额（元）"), { target: { value: "500" } });
  await user.click(screen.getByRole("button", { name: "模拟SC" }));
  expect(onManual).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "super_chat", price: 500 }));
  await user.click(screen.getByRole("button", { name: "上舰" }));
  await user.click(screen.getByRole("button", { name: "提督" }));
  await user.click(screen.getByRole("button", { name: "模拟上舰" }));
  expect(onManual).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "guard", level: 2 }));
});

test("keeps its left panel layout marker and optional workspace class", () => {
  render(
    <MockDanmakuPanel
      active={false}
      className="overlay-covered-on-narrow"
      rate={50}
      totalGenerated={0}
      onStart={vi.fn()}
      onStop={vi.fn()}
      onBurst={vi.fn()}
      onRateChange={vi.fn()}
    />,
  );

  expect(screen.getByLabelText("Mock 弹幕控制")).toHaveClass(
    "overlay-mock-panel",
    "absolute",
    "bottom-14",
    "left-3",
    "pointer-events-auto",
    "box-border",
    "overlay-covered-on-narrow",
  );
});

test("keeps start, burst and rate callbacks", async () => {
  const user = userEvent.setup();
  const onStart = vi.fn();
  const onBurst = vi.fn();
  const onRateChange = vi.fn();
  render(
    <MockDanmakuPanel
      active={false}
      rate={50}
      totalGenerated={0}
      onStart={onStart}
      onStop={vi.fn()}
      onBurst={onBurst}
      onRateChange={onRateChange}
    />,
  );

  await user.click(screen.getByRole("button", { name: "启动 Mock" }));
  await user.click(screen.getByRole("button", { name: "模拟弹幕爆发" }));
  fireEvent.change(screen.getByRole("slider", { name: "Mock 弹幕速率" }), {
    target: { value: "75" },
  });
  expect(onStart).toHaveBeenCalledOnce();
  expect(onBurst).toHaveBeenCalledOnce();
  expect(onRateChange).toHaveBeenCalledWith(75);
  expect(screen.getByRole("slider", { name: "Mock 弹幕速率" })).toHaveAttribute(
    "min",
    "1",
  );
  expect(screen.getByRole("slider", { name: "Mock 弹幕速率" })).toHaveAttribute(
    "max",
    "200",
  );
  expect(screen.getByRole("slider", { name: "Mock 弹幕速率" })).toHaveAttribute(
    "step",
    "1",
  );
});

test("forwards the stop callback when Mock is active", async () => {
  const user = userEvent.setup();
  const onStop = vi.fn();
  render(
    <MockDanmakuPanel
      active
      rate={50}
      totalGenerated={1234}
      onStart={vi.fn()}
      onStop={onStop}
      onBurst={vi.fn()}
      onRateChange={vi.fn()}
    />,
  );

  await user.click(screen.getByRole("button", { name: "停止 Mock" }));
  expect(onStop).toHaveBeenCalledOnce();
  expect(screen.getByText("已生成 1,234 条")).toBeVisible();
});
