import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import { ChromeSettings } from "./ChromeSettings";

afterEach(() => { cleanup(); clearMocks(); });
function mount(registration = "ready", files = "ready", failed = false) {
  const actions: string[] = [];
  const user = userEvent.setup();
  mockIPC((cmd, payload) => {
    if (cmd === "chrome_rooms") return { rooms: [], following: false };
    if (cmd !== "chrome_management") throw new Error(cmd);
    const { action } = payload as { action: string };
    actions.push(action);
    if (failed) { failed = false; throw new Error("读取失败"); }
    if (action === "unregister") registration = "missing";
    if (action === "register") registration = "ready";
    const backup = action === "updateFiles" && files === "changed" ? "E:/备份" : null;
    if (action === "updateFiles") files = "ready";
    return { registration, files, folder: "E:/目录/扩展", version: "1.0.0", backup };
  }, { shouldMockEvents: true });
  render(<ChromeSettings />);
  const click = async (name: string) => user.click(await screen.findByRole("button", { name }));
  return { actions, click };
}

test("首次打开仅检查状态，生成文件后可打开目录手动加载", async () => {
  const { actions, click } = mount("missing", "absent");
  expect(await screen.findByRole("button", { name: "打开目录" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "复制路径" })).toBeDisabled();
  expect(actions).toEqual(["status"]);
  await click("注册助手");
  await click("生成文件");
  expect(await screen.findByText("文件完整")).toBeVisible();
  await click("打开目录");
  expect(actions).toEqual(["status", "register", "updateFiles", "openFolder"]);
});

test("注册状态不代表收到浏览器数据，可同步直播间和视频活动", async () => {
  const { actions, click } = mount();
  expect(await screen.findByText("已注册")).toBeVisible();
  expect(await screen.findByText("暂无数据")).toBeVisible();
  await act(async () => { await emit("chrome-rooms", { rooms: [11, 22], following: true }); });
  expect(await screen.findByText("发现 2 个直播间 · 正在跟随视频")).toBeVisible();
  await click("复制路径");
  expect(await navigator.clipboard.readText()).toBe("E:/目录/扩展");
  await click("打开目录");
  expect(actions).toEqual(["status", "openFolder"]);
});

test("取消注册须再次确认，允许恢复注册", async () => {
  const { actions, click } = mount();
  await click("取消注册"); await click("返回");
  expect(actions).toEqual(["status"]);
  await click("取消注册"); await click("确认取消注册");
  expect(await screen.findByText("未注册")).toBeVisible();
  await click("注册助手");
  expect(await screen.findByText("已注册")).toBeVisible();
  expect(actions).toEqual(["status", "unregister", "register"]);
});

test("检测失败可重试，保护同名助手，更新差异文件后显示备份位置", async () => {
  const { actions, click } = mount("conflict", "changed", true);
  expect(await screen.findByRole("alert")).toHaveTextContent("读取失败");
  await click("刷新状态");
  expect(await screen.findByText("注册位置冲突")).toBeVisible();
  expect(screen.queryByRole("button", { name: /注册/ })).toBeNull();
  await click("更新文件");
  expect(actions).toEqual(["status", "status"]);
  await click("确认恢复");
  expect(await screen.findByText(/原文件备份/)).toHaveTextContent("E:/备份");
  expect(screen.getByRole("button", { name: "更新文件" })).toBeDisabled();
});
