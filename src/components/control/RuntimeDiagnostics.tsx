import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import type { PipelineCounts } from "../../utils/renderPerformance";
import { useSettingsAction } from "../../hooks/control/useSettingsAction";
import { Button } from "../ui";
import { SettingsSection, StatusBanner } from "./settings-ui";

type Runtime = {
  version: string;
  os: string;
  arch: string;
  uptimeSeconds: number;
  logTail: string;
};

// 只在按下查看/刷新时向弹幕窗索要一次快照，不向设置窗转发逐条消息。
async function requestCounts() {
  let finish!: (counts: PipelineCounts | null) => void;
  const result = new Promise<PipelineCounts | null>((resolve) => { finish = resolve; });
  const stop = await listen<PipelineCounts>("pipeline-counts", (event) => finish(event.payload));
  const timer = window.setTimeout(() => finish(null), 1500);
  try {
    await emitTo("main", "request-pipeline-counts");
    return await result;
  } finally {
    window.clearTimeout(timer);
    stop();
  }
}

export function RuntimeDiagnostics() {
  const [snapshot, setSnapshot] = useState<{ runtime: Runtime; counts: PipelineCounts | null }>();
  const { busy, error, run } = useSettingsAction();
  const refresh = () => run(async () => {
    const [runtime, counts] = await Promise.all([
      invoke<Runtime>("read_runtime_diagnostics"), requestCounts().catch(() => null),
    ]);
    if (!runtime) throw new Error("当前环境无法读取运行信息");
    setSnapshot({ runtime, counts });
  });
  const { runtime, counts } = snapshot ?? {};
  return (
    <SettingsSection title="运行诊断" description="查看本次运行的弹幕计数和最近日志"
      actions={<Button size="sm" disabled={busy} onClick={refresh}>{busy ? "读取中…" : runtime ? "刷新快照" : "查看运行信息"}</Button>}>
      {error && <StatusBanner title="运行信息读取失败" description={error} tone="danger" />}
      {runtime ? <div className="grid min-w-0 gap-2 px-4 py-3 text-[12px] leading-5">
        <div>LiveBell {runtime.version} · {runtime.os} {runtime.arch} · 已运行 {Math.floor(runtime.uptimeSeconds / 60)} 分 {runtime.uptimeSeconds % 60} 秒</div>
        {counts ? <>
          <div className="grid grid-cols-3 gap-2 text-[var(--drift-ui-ink-soft)]">
            <span>收到 {counts.received}</span><span>通过过滤 {counts.accepted}</span><span>过滤 {counts.byType + counts.byWord + counts.byRule}</span>
          </div>
          <div className="text-[11px] text-[var(--drift-ui-muted)]">过滤原因：显示开关 {counts.byType} · 屏蔽词 {counts.byWord} · 隐藏规则 {counts.byRule}</div>
        </> : <span>未收到弹幕窗计数，请刷新重试。</span>}
        <details>
          <summary className="cursor-pointer">最近日志（最多 40 行）</summary>
          <pre className="settings-scroll-list mb-0 max-h-48 select-text overflow-y-auto whitespace-pre-wrap break-all rounded-md bg-[var(--drift-ui-surface)] p-2 text-[11px] leading-4">{runtime.logTail || "暂无日志"}</pre>
        </details>
      </div> : <div className="px-4 py-2 text-[11px] leading-5 text-[var(--drift-ui-muted)]">计数包含直播、视频和模拟弹幕。通过过滤的消息仍需排队显示。</div>}
    </SettingsSection>
  );
}
