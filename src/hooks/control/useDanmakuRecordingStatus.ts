import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  EMPTY_DANMAKU_RECORDING_STATUS,
  type DanmakuRecordingStatus,
} from "../../types/recording";

export function useDanmakuRecordingStatus() {
  const [status, setStatus] = useState<DanmakuRecordingStatus>(
    EMPTY_DANMAKU_RECORDING_STATUS,
  );
  const [commandError, setCommandError] = useState("");
  const [saving, setSaving] = useState(false);
  const revision = useRef(0);

  useEffect(() => {
    let disposed = false;
    const initialRevision = revision.current;
    let unlisten: (() => void) | null = null;

    // 先订阅再拉快照，避免在两者之间漏掉断开房间的通知。
    void listen<DanmakuRecordingStatus>("danmaku-recording-status", (event) => {
      if (disposed) return;
      revision.current++;
      setStatus(event.payload);
    })
      .then((disposeListener) => {
        if (disposed) {
          disposeListener();
        } else {
          unlisten = disposeListener;
        }
      })
      .catch(() => undefined)
      .then(async () => {
        if (disposed) return;
        const snapshot = await invoke<DanmakuRecordingStatus>("get_danmaku_recording_status");
        if (!disposed && revision.current === initialRevision) setStatus(snapshot);
      })
      .catch(() => undefined);

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  async function runCommand(command: string, payload?: Record<string, unknown>) {
    const changesStatus = command !== "open_danmaku_record_dir";
    const beforeCommand = revision.current;
    if (changesStatus) setSaving(true);
    setCommandError("");
    try {
      const snapshot = await invoke<DanmakuRecordingStatus | null>(command, payload);
      // 后端可能没有状态变化事件，命令本身仍会返回最新快照。
      if (changesStatus && snapshot && revision.current === beforeCommand) {
        revision.current++;
        setStatus(snapshot);
      }
    } catch (error) {
      setCommandError(String(error));
    } finally {
      if (changesStatus) setSaving(false);
    }
  }

  return {
    commandError,
    saving,
    openDirectory: () => runCommand("open_danmaku_record_dir"),
    retry: () => runCommand("retry_danmaku_recording"),
    setEnabled: (enabled: boolean) =>
      runCommand("set_danmaku_recording_enabled", { enabled }),
    status,
  };
}
