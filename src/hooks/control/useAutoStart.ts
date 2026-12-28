import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

// 启动页每次打开都读取当前用户的 Run 项；不要让过期的读取覆盖刚写入的状态。
export function useAutoStart(active = true) {
  const [autoStartEnabled, setAutoStartEnabled] = useState(false);
  const [autoStartError, setAutoStartError] = useState<string | null>(null);
  const [isAutoStartBusy, setIsAutoStartBusy] = useState(true);
  const revision = useRef(0);
  const writing = useRef(false);

  const refreshAutoStart = useCallback(async () => {
    if (writing.current) return;
    const id = ++revision.current;
    setIsAutoStartBusy(true);
    try {
      const enabled = await invoke<boolean>("autostart_is_enabled");
      if (id !== revision.current) return;
      setAutoStartEnabled(enabled);
      setAutoStartError(null);
    } catch (error) {
      if (id === revision.current) setAutoStartError(String(error));
    } finally {
      if (id === revision.current) setIsAutoStartBusy(false);
    }
  }, []);

  useEffect(() => {
    if (active) void refreshAutoStart();
  }, [active, refreshAutoStart]);

  const toggleAutoStart = useCallback(async (enabled: boolean) => {
    if (writing.current) return;
    writing.current = true;
    ++revision.current;
    setIsAutoStartBusy(true);
    setAutoStartError(null);
    try {
      await invoke("autostart_set_enabled", { enabled });
      setAutoStartEnabled(enabled);
    } catch (error) {
      setAutoStartError(String(error));
    } finally {
      writing.current = false;
      setIsAutoStartBusy(false);
    }
  }, []);

  return { autoStartEnabled, autoStartError, isAutoStartBusy, refreshAutoStart, toggleAutoStart };
}
