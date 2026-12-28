import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Copy, FolderOpen, RefreshCw } from "lucide-react";
import { Button } from "../ui";
import { SettingsPage, SettingsRow, SettingsSection, StatusBanner, StatusDot } from "./settings-ui";

type Action = "status" | "register" | "unregister" | "openFolder" | "updateFiles";
type Activity = { rooms: number[]; following: boolean };
type Snapshot = {
  folder: string; version: string; backup: string | null;
  registration: "ready" | "missing" | "repair" | "conflict";
  files: "absent" | "ready" | "changed" | "missing" | "conflict";
};
const registrationLabels = { ready: "已注册", missing: "未注册", repair: "注册信息异常", conflict: "注册位置冲突" };
const fileLabels = { absent: "尚未生成", ready: "文件完整", missing: "文件缺失", changed: "与内置文件不同", conflict: "目录异常" };

export function ChromeSettings() {
  const [info, setInfo] = useState<Snapshot>();
  const [activity, setActivity] = useState<Activity>();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<"unregister" | "updateFiles" | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const request = useRef(0);
  const activityRevision = useRef(0);
  const path = useRef<HTMLSpanElement>(null);
  async function run(action: Action) {
    const id = ++request.current;
    setBusy(true);
    setError("");
    setMessage("");
    setConfirm(null);
    try {
      const next = await invoke<Snapshot>("chrome_management", { action });
      if (id !== request.current) return;
      setInfo(next);
      if (action === "register") setMessage(next.files === "absent" ? "已注册助手。请先生成扩展文件，再到 Chrome 加载。" : "已注册助手。请在 Chrome 中加载或重新加载扩展。");
      if (action === "unregister") setMessage("已取消注册。下次连接前请重新注册助手。");
      if (action === "updateFiles") setMessage((info?.files === "absent" ? "已生成扩展文件，请复制路径并在 Chrome 中加载。" : "文件已恢复，请在 Chrome 中重新加载扩展。") + (next.backup ? " 原文件备份：" + next.backup : ""));
    } catch (e) {
      if (id === request.current) setError(String(e));
    } finally {
      if (id === request.current) setBusy(false);
    }
  }
  async function readActivity() {
    const revision = ++activityRevision.current;
    const data = await invoke<Activity>("chrome_rooms").catch(() => undefined);
    if (revision === activityRevision.current) setActivity(data);
  }
  useEffect(() => {
    let alive = true;
    void run("status");
    let unsubscribe: (() => void) | undefined;
    void listen<Activity>("chrome-rooms", ({ payload }) => {
      if (!alive) return;
      ++activityRevision.current;
      setActivity(payload);
    }).then((release) => {
      if (!alive) return release();
      unsubscribe = release;
      void readActivity();
    }).catch(() => { if (alive) void readActivity(); });
    return () => {
      alive = false;
      ++request.current;
      ++activityRevision.current;
      unsubscribe?.();
    };
  }, []);

  async function copyFolder(folder: string) {
    setMessage(""); setError("");
    try {
      await navigator.clipboard.writeText(folder);
      setMessage("已复制扩展目录。");
    } catch {
      if (path.current) window.getSelection()?.selectAllChildren(path.current);
      setError("无法自动复制，请选中目录路径并按 Ctrl+C。");
    }
  }

  const active = activity && (activity.rooms.length > 0 || activity.following);
  const registered = info?.registration === "ready";
  const absent = info?.files === "absent";
  const ready = info?.files === "ready";
  return (
    <SettingsPage>
      <SettingsSection title="Chrome 扩展" actions={
        <Button size="sm" disabled={busy} onClick={() => { void run("status"); void readActivity(); }}>
          <RefreshCw size={13} />{busy ? "检查中…" : "刷新状态"}
        </Button>
      }>
        <SettingsRow label="浏览器活动" description={active
          ? [activity.rooms.length ? "发现 " + activity.rooms.length + " 个直播间" : "", activity.following ? "正在跟随视频" : ""].filter(Boolean).join(" · ")
          : "请在 Chrome 中确认扩展已启用，并打开 B 站直播间。"}
          control={<StatusDot tone={active ? "success" : "neutral"} label={!activity ? "状态未知" : active ? "已收到数据" : "暂无数据"} />} />
        {info && <SettingsRow label="本机助手" description={info.registration === "conflict" ? "同名注册指向其他位置或文件异常，已停止修改。" : "仅为当前 Windows 用户注册，允许 Chrome 连接此版本的 LiveBell。"}
          control={<div className="flex flex-wrap items-center gap-2">
            <StatusDot label={registrationLabels[info.registration]} tone={registered ? "success" : "warning"} />
            {info.registration !== "conflict" && <Button size="sm" disabled={busy} onClick={() => void run("register")} variant={registered ? "secondary" : "primary"}>
              {info.registration === "missing" ? "注册助手" : "重新注册"}
            </Button>}
            {(registered || info.registration === "repair") && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm("unregister")}>取消注册</Button>}
          </div>} />}
      </SettingsSection>
      {error && <StatusBanner title="操作未完成" tone="danger" description={error} />}
      {message && <StatusBanner title="操作完成" tone="success" description={message} />}
      {confirm && <StatusBanner tone="warning" title={confirm === "unregister" ? "取消本机助手注册？" : "恢复内置扩展文件？"}
        description={confirm === "unregister" ? "现有会话可继续使用。取消后不能新建连接，Chrome 中的扩展会保留。" : "现有差异文件将备份到扩展目录旁，再写入当前版本内置的文件。"}
        actions={<><Button size="sm" onClick={() => setConfirm(null)}>返回</Button>
          <Button size="sm" variant="danger" disabled={busy} onClick={() => void run(confirm)}>{confirm === "unregister" ? "确认取消注册" : "确认恢复"}</Button></>} />}
      {info && <SettingsSection title="扩展文件" description={"内置 v" + info.version + " · 仅使用本机文件"}>
        <SettingsRow label="文件状态" description={info.files === "conflict" ? "请检查扩展目录内的链接或同名文件夹。" : "更新文件后需在 Chrome 中重新加载。"}
          control={<div className="flex flex-wrap items-center gap-2">
            <StatusDot label={fileLabels[info.files]} tone={ready ? "success" : "warning"} />
            <Button size="sm" disabled={busy || ready || info.files === "conflict"} onClick={() => absent ? void run("updateFiles") : setConfirm("updateFiles")}>
              {absent ? "生成文件" : info.files === "missing" ? "修复文件" : "更新文件"}
            </Button>
          </div>} />
        <SettingsRow label="扩展目录" description={<span ref={path} className="select-text break-all">{info.folder}</span>}
          control={<div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy || absent} onClick={() => void copyFolder(info.folder)}><Copy size={13} />复制路径</Button>
            <Button size="sm" disabled={busy || absent || info.files === "conflict"} onClick={() => void run("openFolder")}><FolderOpen size={13} />打开目录</Button>
          </div>} />
      </SettingsSection>}
      <SettingsSection title="加载与使用">
        <ol className="m-0 grid list-decimal gap-1.5 py-3 pl-8 pr-4 text-[12px] leading-5 text-[var(--drift-ui-ink-soft)]">
          <li>首次使用时，点击「注册助手」和「生成文件」，再复制扩展目录。</li>
          <li>在 Chrome 地址栏输入 <code className="select-text">chrome://extensions</code>，开启「开发者模式」。</li>
          <li>点击「加载已解压的扩展程序」，选择上方目录。已从此目录加载过的扩展只需重新加载。</li>
          <li>打开 B 站直播间，在 LiveBell 首页选择连接，或点击扩展图标。播放视频时，点击图标可开始或停止跟随。</li>
        </ol>
      </SettingsSection>
    </SettingsPage>
  );
}
