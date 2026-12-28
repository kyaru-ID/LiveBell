import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  defaultOverlayShortcutLabel,
  defaultSendDanmakuShortcutLabel,
  defaultShortcutLabel,
  type AppConfig,
} from "../../types/config";
import type { AppConfigUpdater } from "./useControlConfig";

type UseShortcutSettingsParams = {
  config: AppConfig;
  saveConfig: (updater: AppConfigUpdater) => Promise<void>;
};

export function useShortcutSettings({
  config,
  saveConfig,
}: UseShortcutSettingsParams) {
  const [draftShortcut, setDraftShortcut] = useState(
    config.shortcuts.toggleEditMode,
  );
  const [draftOverlayShortcut, setDraftOverlayShortcut] = useState(
    config.shortcuts.toggleOverlayWindow,
  );
  const [draftSendShortcut, setDraftSendShortcut] = useState(
    config.shortcuts.openSendDanmaku,
  );
  const [shortcutError, setShortcutError] = useState("");

  useEffect(() => {
    setDraftShortcut(config.shortcuts.toggleEditMode);
  }, [config.shortcuts.toggleEditMode]);

  useEffect(() => {
    setDraftOverlayShortcut(config.shortcuts.toggleOverlayWindow);
  }, [config.shortcuts.toggleOverlayWindow]);

  useEffect(() => {
    setDraftSendShortcut(config.shortcuts.openSendDanmaku);
  }, [config.shortcuts.openSendDanmaku]);

  const [shortcutBusy, setShortcutBusy] = useState(false);
  const pending = useRef(false);
  const commands = {
    toggleEditMode: "set_edit_mode_shortcut",
    toggleOverlayWindow: "set_overlay_window_shortcut",
    openSendDanmaku: "set_send_danmaku_shortcut",
  };
  async function apply(key: keyof typeof commands, shortcut: string) {
    if (pending.current) return;
    pending.current = true;
    setShortcutBusy(true);
    setShortcutError("");
    const command = commands[key];
    const previous = config.shortcuts[key];
    try {
      const result = await invoke<{ shortcut: string }>(command, { shortcut });
      try {
        await saveConfig((current) => ({
          ...current,
          shortcuts: { ...current.shortcuts, [key]: result.shortcut },
        }));
      } catch (error) {
        if (previous !== result.shortcut) {
          try {
            await invoke(command, { shortcut: previous });
          } catch (restoreError) {
            throw new Error(String(error) + "；恢复原快捷键失败：" + String(restoreError));
          }
        }
        throw error;
      }
      const setDraft = {
        toggleEditMode: setDraftShortcut,
        toggleOverlayWindow: setDraftOverlayShortcut,
        openSendDanmaku: setDraftSendShortcut,
      }[key];
      setDraft(result.shortcut);
    } catch (error) {
      setShortcutError(String(error));
    } finally {
      pending.current = false;
      setShortcutBusy(false);
    }
  }

  return {
    draftOverlayShortcut,
    draftSendShortcut,
    draftShortcut,
    shortcutBusy,
    resetOverlayShortcut: () => apply("toggleOverlayWindow", defaultOverlayShortcutLabel()),
    resetSendShortcut: () => apply("openSendDanmaku", defaultSendDanmakuShortcutLabel()),
    resetShortcut: () => apply("toggleEditMode", defaultShortcutLabel()),
    saveOverlayShortcut: () => apply("toggleOverlayWindow", draftOverlayShortcut),
    saveSendShortcut: () => apply("openSendDanmaku", draftSendShortcut),
    saveShortcut: () => apply("toggleEditMode", draftShortcut),
    setDraftOverlayShortcut,
    setDraftSendShortcut,
    setDraftShortcut,
    shortcutError,
  };
}
