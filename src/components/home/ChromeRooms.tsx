import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { MonitorPlay, Radio } from "lucide-react";
import { Button } from "../ui";

type Status = { rooms: number[]; following: boolean };
const labels: Record<string, string> = {
  "live-requested": "已请求连接，请查看房间状态",
  "live-active": "该房间已在连接列表中",
  "live-limit": "已达 5 个房间上限，请先断开一个",
  "live-retry": "请在现有房间卡片上重试",
};
export function ChromeRooms() {
  const [state, setState] = useState<Status>({ rooms: [], following: false });
  const [pending, setPending] = useState<number | null>(null);
  const [hint, setHint] = useState("");
  useEffect(() => {
    let alive = true;
    let updated = false;
    const release = listen<Status>("chrome-rooms", ({ payload }) => {
      if (!alive) return;
      updated = true;
      setState(payload);
      setHint("");
    });
    void release.then(() => invoke<Status>("chrome_rooms")).then((data) => {
      if (alive && !updated && data?.rooms) setState(data);
    }).catch(() => {});
    return () => { alive = false; void release.then(fn => fn()).catch(() => {}); };
  }, []);
  async function connect(roomId: number) {
    setPending(roomId);
    try {
      const reply = await invoke<string>("chrome_connect", { roomId });
      setHint(`${roomId} · ${labels[reply] ?? "连接失败"}`);
    } catch (e) { setHint(String(e)); }
    finally { setPending(null); }
  }
  if (!state.rooms.length && !state.following) return null;
  return (
    <div className="mt-3 grid gap-2 text-xs text-[var(--drift-ui-ink-soft)]" aria-label="Chrome 直播间">
      {state.rooms.length > 0 && <div className="flex max-h-28 flex-wrap items-center gap-2 overflow-auto">
        <span className="inline-flex items-center gap-1"><Radio size={14} /> Chrome</span>
        {state.rooms.map(id => <Button key={id} size="sm" disabled={pending !== null}
          onClick={() => void connect(id)} title={`临时连接直播间 ${id}`}>
          {pending === id ? "连接中…" : `连接 ${id}`}
        </Button>)}
      </div>}
      {state.following && <span className="inline-flex items-center gap-1"><MonitorPlay size={14} /> 正在跟随 Chrome 视频，再点扩展图标可停止</span>}
      {hint && <span role="status">{hint}</span>}
    </div>
  );
}
