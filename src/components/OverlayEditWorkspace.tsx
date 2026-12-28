import { useState, type MouseEvent } from "react";
import { Activity, BarChart3, Beaker, Check, History } from "lucide-react";
import type { RoomSourceOption } from "../types/roomSession";
import type { ScopedStatsSnapshots } from "../utils/danmakuStats";
import { DanmakuHistoryDrawer, type HistoryMessage } from "./DanmakuHistoryDrawer";
import type { HistoryFeed } from "../utils/danmakuHistory";
import { RenderPerformanceDrawer, type PerformancePanel } from "./RenderPerformanceDrawer";
import { DanmakuStatsDrawer } from "./DanmakuStatsDrawer";
import { MockDanmakuPanel, type MockDanmakuPanelProps } from "./MockDanmakuPanel";
import { OverlayControlDock } from "./OverlayControlDock";
import { IconButton, Tooltip, TooltipProvider } from "./ui";

export type OverlayResizeDirection =
  | "NorthWest"
  | "NorthEast"
  | "SouthEast"
  | "SouthWest";

export type OverlayMockProps = Omit<MockDanmakuPanelProps, "className" | "raised">;

type OverlayEditWorkspaceProps = {
  historyInitialQuery?: string;
  historyMessages?: HistoryMessage[];
  historyFeed?: HistoryFeed;
  performancePanel?: PerformancePanel | null;
  onTogglePerformance?: () => void;
  mock: OverlayMockProps | null;
  onDragStart: (event: MouseEvent<HTMLElement>) => void;
  onExit: () => void;
  onResizeStart: (
    direction: OverlayResizeDirection,
    event: MouseEvent<HTMLButtonElement>,
  ) => void;
  onShowMock: () => void;
  onToggleHistory: () => void;
  onToggleStats: () => void;
  /** 有视频弹幕进度条时，Mock 面板上移一栏。 */
  raiseMock?: boolean;
  roomSources: RoomSourceOption[];
  shortcut: string;
  showHistory: boolean;
  showStats: boolean;
  statsSnapshots: ScopedStatsSnapshots;
};

const RESIZE_DIRECTIONS = [
  {
    direction: "NorthWest",
    label: "左上角",
    className: "overlay-resize-northwest",
  },
  {
    direction: "NorthEast",
    label: "右上角",
    className: "overlay-resize-northeast",
  },
  {
    direction: "SouthEast",
    label: "右下角",
    className: "overlay-resize-southeast",
  },
  {
    direction: "SouthWest",
    label: "左下角",
    className: "overlay-resize-southwest",
  },
] as const;

export function OverlayEditWorkspace(props: OverlayEditWorkspaceProps) {
  const [mockExpanded, setMockExpanded] = useState(true);
  const drawerOpen = props.showHistory || props.showStats || !!props.performancePanel;

  return (
    <TooltipProvider delayDuration={300}>
      <section
        aria-label="弹幕编辑工作台"
        className="drift-overlay-workspace pointer-events-none absolute inset-0 z-[2] select-none"
      >
        <section
          aria-label="拖动弹幕窗口"
          className="overlay-drag-region pointer-events-auto"
          data-tauri-drag-region
          onMouseDown={props.onDragStart}
        >
          <span className="drift-theme-transition overlay-drag-label">
            拖动调整弹幕区域位置
          </span>
        </section>

        <OverlayControlDock
          drawerOpen={drawerOpen}
          onTogglePerformance={props.onTogglePerformance}
          showPerformance={!!props.performancePanel}
          mockActive={props.mock?.active ?? null}
          mockExpanded={mockExpanded}
          onToggleMock={() => setMockExpanded(value => !value)}
          onExit={props.onExit}
          onToggleHistory={props.onToggleHistory}
          onToggleStats={props.onToggleStats}
          shortcut={props.shortcut}
          showHistory={props.showHistory}
          showStats={props.showStats}
        />

        {props.mock ? (
          <MockDanmakuPanel
            {...props.mock}
            className={!mockExpanded ? "is-collapsed" : drawerOpen ? "overlay-covered-on-narrow" : undefined}
            raised={props.raiseMock}
          />
        ) : null}

        {props.showHistory ? (
          <DanmakuHistoryDrawer
            initialQuery={props.historyInitialQuery}
            {...(props.historyFeed ? { feed: props.historyFeed } : { messages: props.historyMessages ?? [] })}
            onClose={props.onToggleHistory}
            roomSources={props.roomSources}
          />
        ) : null}
        {props.showStats ? (
          <DanmakuStatsDrawer
            onClose={props.onToggleStats}
            roomSources={props.roomSources}
            feed={props.historyFeed}
            snapshots={props.statsSnapshots}
          />
        ) : null}

        {props.performancePanel && props.onTogglePerformance && (
          <RenderPerformanceDrawer {...props.performancePanel} onClose={props.onTogglePerformance} />
        )}

        {drawerOpen ? (
          <nav
            aria-label="窄屏工作台模式"
            className="drift-theme-transition overlay-narrow-rail pointer-events-auto"
          >
            {props.mock ? (
              <Tooltip content="Mock 控制">
                <IconButton
                  aria-label="显示 Mock 控制"
                  onClick={() => {
                    setMockExpanded(true);
                    props.onShowMock();
                  }}
                  size="sm"
                >
                  <Beaker aria-hidden="true" size={14} />
                </IconButton>
              </Tooltip>
            ) : null}
            <Tooltip content="弹幕历史">
              <IconButton
                active={props.showHistory}
                aria-label="显示弹幕历史"
                aria-pressed={props.showHistory}
                onClick={props.onToggleHistory}
                size="sm"
              >
                <History aria-hidden="true" size={14} />
              </IconButton>
            </Tooltip>
            <Tooltip content="弹幕统计">
              <IconButton
                active={props.showStats}
                aria-label="显示弹幕统计"
                aria-pressed={props.showStats}
                onClick={props.onToggleStats}
                size="sm"
              >
                <BarChart3 aria-hidden="true" size={14} />
              </IconButton>
            </Tooltip>
            {props.onTogglePerformance && (
              <Tooltip content="渲染性能">
                <IconButton
                  active={!!props.performancePanel}
                  aria-label="显示渲染性能"
                  aria-pressed={!!props.performancePanel}
                  onClick={props.onTogglePerformance}
                  size="sm"
                >
                  <Activity aria-hidden="true" size={14} />
                </IconButton>
              </Tooltip>
            )}
            <Tooltip content="完成编辑">
              <IconButton
                aria-label="完成编辑"
                className="mt-auto"
                onClick={props.onExit}
                size="sm"
                variant="primary"
              >
                <Check aria-hidden="true" size={14} />
              </IconButton>
            </Tooltip>
          </nav>
        ) : null}

        {RESIZE_DIRECTIONS.map((item) => (
          <button
            aria-label={`${item.label}缩放弹幕窗口`}
            className={`overlay-resize-handle ${item.className}`}
            key={item.direction}
            onMouseDown={(event) => props.onResizeStart(item.direction, event)}
            type="button"
          />
        ))}
      </section>
    </TooltipProvider>
  );
}
