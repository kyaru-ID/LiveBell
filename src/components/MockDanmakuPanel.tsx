import { useState } from "react";
import { MOCK_BURST_SIZE, MOCK_MAX_RATE, weightSum, type ManualMock, type MockSettings } from "../data/mockDanmaku";
import { ManualSimulation, MockNumber, MockScenarios } from "./MockControls";
import { classNames } from "../utils/classNames";
import { Button } from "./ui";

export type MockDanmakuPanelProps = {
  settings?: MockSettings;
  elapsed?: number;
  blocked?: boolean;
  onSettings?: (settings: MockSettings) => void;
  onManual?: (input: ManualMock) => void;
  onClear?: () => void;
  active: boolean;
  className?: string;
  /** 视频弹幕进度条占了一栏时，面板整体上移让位。 */
  raised?: boolean;
  rate: number;
  totalGenerated: number;
  onStart: () => void;
  onStop: () => void;
  onRateChange: (rate: number) => void;
  onBurst: () => void;
};

export function MockDanmakuPanel({
  active,
  className,
  raised = false,
  rate,
  totalGenerated,
  onStart,
  onStop,
  onRateChange,
  onBurst,
  settings,
  elapsed,
  blocked,
  onSettings,
  onManual,
  onClear,
}: MockDanmakuPanelProps) {
  const [manual, setManual] = useState(false);
  const empty = !!settings && !weightSum(settings.weights);
  const currentRate = settings?.rate ?? rate;
  return (
    <section
      aria-label="Mock 弹幕控制"
      className={classNames(
        "drift-theme-transition overlay-mock-panel pointer-events-auto absolute bottom-14 left-3 z-[2] box-border grid min-w-[220px] select-none gap-2 rounded-drift border border-[var(--drift-ui-border)] bg-[var(--drift-ui-overlay-glass)] px-3 py-2.5 text-[var(--drift-ui-ink)] shadow-[0_12px_32px_var(--drift-ui-overlay-shadow)] backdrop-blur-[20px]",
        className,
        raised ? "is-raised" : "",
      )}
    >
      <header className="flex items-center justify-between gap-2">
        <strong className="drift-theme-transition text-[11px] font-semibold text-[var(--drift-ui-signal-text)]">
          Mock 弹幕
        </strong>
        {onClear && !blocked && <Button size="sm" variant="ghost" onClick={onClear}>清屏</Button>}
        {onManual && !blocked && <Button size="sm" variant="ghost" onClick={() => setManual(value => !value)}>
          {manual ? "自动模拟" : "单条模拟"}
        </Button>}
      </header>

      {blocked && <span className="text-xs" role="status">断开直播和视频后可模拟</span>}
      <div hidden={blocked}>
      {onManual && <div hidden={!manual}><ManualSimulation onManual={onManual} /></div>}
      <div hidden={manual}>
      {settings && onSettings && <MockScenarios settings={settings} onChange={onSettings} />}
      <div className="mock-controls mock-rate mt-2">
        速率
        <input
          aria-label="Mock 弹幕速率"
          className="overlay-mock-slider w-full accent-[var(--drift-ui-signal)]"
          max={MOCK_MAX_RATE}
          min="1"
          onChange={event => onRateChange(Number(event.currentTarget.value))}
          step="1"
          type="range"
          value={currentRate}
        />
        <MockNumber rate label="每秒条数" value={currentRate} onChange={onRateChange} />
        条/秒
      </div>
      <div className="my-2 grid grid-cols-2 gap-1.5">
        <Button
          aria-label={active ? "停止 Mock" : "启动 Mock"}
          disabled={!active && empty}
          className="!border-[var(--drift-ui-border)] !bg-[var(--drift-ui-raised)] !text-[var(--drift-ui-ink-soft)] !shadow-none hover:!border-[var(--drift-ui-border-strong)] hover:!bg-[var(--drift-ui-overlay-button-hover)] hover:!text-[var(--drift-ui-ink)] focus-visible:!ring-[color-mix(in_srgb,var(--drift-ui-signal)_25%,transparent)]"
          onClick={active ? onStop : onStart}
          size="sm"
          variant="secondary"
        >
          {active ? "停止" : "启动"}
        </Button>
        <Button
          aria-label="模拟弹幕爆发"
          disabled={empty}
          className="!border-[var(--drift-ui-border)] !bg-[var(--drift-ui-raised)] !text-[var(--drift-ui-ink-soft)] !shadow-none hover:!border-[var(--drift-ui-border-strong)] hover:!bg-[var(--drift-ui-overlay-button-hover)] hover:!text-[var(--drift-ui-ink)] focus-visible:!ring-[color-mix(in_srgb,var(--drift-ui-signal)_25%,transparent)]"
          onClick={onBurst}
          size="sm"
          variant="secondary"
        >
          爆发 {MOCK_BURST_SIZE} 条
        </Button>
      </div>

      </div>

      <footer className="flex flex-wrap items-center gap-1.5">
        <span
          className={classNames(
            "drift-theme-transition size-1.5 shrink-0 rounded-full",
            active
              ? "bg-[var(--drift-ui-success)]"
              : "bg-[var(--drift-ui-disabled)]",
          )}
        />
        <span className="drift-theme-transition text-[11px] text-[var(--drift-ui-overlay-auxiliary)]">
          {active ? "运行中" : "已停止"}
        </span>
        {elapsed !== undefined && (active || elapsed > 0) && <span className="text-[11px]">{elapsed} 秒</span>}
        {active && manual && <Button size="sm" onClick={onStop}>停止</Button>}
        <span className="drift-data-text drift-theme-transition ml-auto text-[10px] text-[var(--drift-ui-muted)]">
          已生成 {totalGenerated.toLocaleString()} 条
        </span>
      </footer>
      </div>
    </section>
  );
}
