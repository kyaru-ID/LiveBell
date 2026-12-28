import { act, renderHook, waitFor } from "@testing-library/react";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, expect, test, vi } from "vitest";
import { DEFAULT_APP_CONFIG } from "../../types/config";
import { useAutoStart } from "./useAutoStart";
import { useDiagnosticsPanel } from "./useDiagnosticsPanel";
import { useShortcutSettings } from "./useShortcutSettings";

afterEach(clearMocks);

test("诊断只接受十进制正整数，更换房间即清除旧结果", async () => {
  const calls = vi.fn(() => [{ key: "room-init" }]);
  mockIPC(calls);
  const { result } = renderHook(() => useDiagnosticsPanel(""));
  for (const value of ["0", "0x12", "12e2", "9007199254740992"]) {
    act(() => result.current.setDiagnosticRoomId(value));
    await act(() => result.current.testApi());
    expect(result.current.apiTestError).toContain("有效");
  }
  expect(calls).not.toHaveBeenCalled();
  act(() => result.current.setDiagnosticRoomId(" 123 "));
  await act(() => result.current.testApi());
  expect(calls.mock.calls[0]).toEqual(["test_bilibili_api", { roomId: 123 }]);
  expect(result.current.apiTestSteps).toHaveLength(1);
  act(() => result.current.setDiagnosticRoomId("456"));
  expect(result.current.apiTestSteps).toEqual([]);
});

test("跨页的旧自启状态读取不会覆盖新保存的结果", async () => {
  let finish!: (value: boolean) => void;
  const old = new Promise<boolean>((resolve) => { finish = resolve; });
  let reads = 0;
  mockIPC((cmd) => cmd === "autostart_is_enabled" ? (++reads === 1 ? old : false) : null);
  const { result, rerender } = renderHook((active: boolean) => useAutoStart(active), { initialProps: true });
  expect(result.current.isAutoStartBusy).toBe(true);
  rerender(false);
  rerender(true);
  await waitFor(() => expect(result.current.isAutoStartBusy).toBe(false));
  await act(() => result.current.toggleAutoStart(true));
  await act(async () => { finish(false); await old; });
  expect(result.current.autoStartEnabled).toBe(true);
});

test("快捷键持久化失败时恢复原组合，并拦截重复保存", async () => {
  const applied: string[] = [];
  mockIPC((cmd, payload) => {
    if (cmd !== "set_edit_mode_shortcut") throw new Error(cmd);
    const { shortcut } = payload as { shortcut: string };
    applied.push(shortcut);
    return { shortcut };
  });
  const saveConfig = vi.fn().mockRejectedValue(new Error("磁盘不可写"));
  const { result } = renderHook(() => useShortcutSettings({ config: DEFAULT_APP_CONFIG, saveConfig }));
  act(() => result.current.setDraftShortcut("Control+Alt+Z"));
  await act(async () => { await Promise.all([result.current.saveShortcut(), result.current.saveShortcut()]); });
  expect(applied).toEqual(["Control+Alt+Z", DEFAULT_APP_CONFIG.shortcuts.toggleEditMode]);
  expect(result.current.shortcutError).toContain("磁盘不可写");
  expect(result.current.shortcutBusy).toBe(false);
  expect(saveConfig).toHaveBeenCalledOnce();
});
