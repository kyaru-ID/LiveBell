import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { classNames } from "../../utils/classNames";
import { Tooltip, TooltipProvider } from "../ui";
import {
  SETTINGS_NAV_GROUPS,
  type SettingsTab,
} from "./settingsNavigation";

type SettingsSidebarProps = {
  activeTab: SettingsTab;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  onTabChange: (tab: SettingsTab) => void;
};

export function SettingsSidebar({
  activeTab,
  collapsed,
  onCollapsedChange,
  onTabChange,
}: SettingsSidebarProps) {
  const hideLabels = collapsed;

  return (
    <TooltipProvider delayDuration={300}>
      <aside
        className={classNames(
          "drift-settings-sidebar box-border flex min-h-0 shrink-0 flex-col border-r border-drift-line bg-[var(--drift-ui-sidebar)] py-2.5 max-[619px]:w-11 max-[619px]:px-1.5",
          hideLabels ? "w-11 px-1.5" : "w-[152px] px-2",
        )}
      >
        {/* 侧栏顶部不再重复应用名：窗口标题栏已经写了「LiveBell 设置」，这里再放一遍纯属冗余（用户要求去掉）。 */}
        <nav aria-label="设置分类" className="settings-scroll-list min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
          {SETTINGS_NAV_GROUPS.map((group) => (
            <div className="mb-2" key={group.label}>
              <p
                className={classNames(
                  "drift-theme-transition mb-1 mt-0 px-2 text-[11px] font-semibold text-[var(--drift-ui-muted)] max-[619px]:sr-only",
                  hideLabels && "sr-only",
                )}
              >
                {group.label}
              </p>
              <div className="grid gap-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = item.id === activeTab;
                  return (
                    <Tooltip content={item.label} key={item.id}>
                      <button
                        aria-current={active ? "page" : undefined}
                        aria-label={item.label}
                        className={classNames(
                          "drift-theme-transition relative flex min-h-9 w-full items-center gap-2 rounded-lg border-0 bg-transparent px-2 text-left text-[13px] text-[var(--drift-ui-muted)] hover:bg-[var(--drift-ui-hover)] hover:text-drift-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drift-signal/45 max-[619px]:justify-center max-[619px]:px-0",
                          hideLabels && "justify-center !px-0",
                          active && "bg-[var(--drift-ui-selected)] text-drift-ink",
                        )}
                        onClick={() => onTabChange(item.id)}
                        type="button"
                      >
                        {active ? (
                          <span className="drift-theme-transition absolute -left-2 h-4 w-0.5 rounded-full bg-drift-signal shadow-[0_0_9px_color-mix(in_srgb,var(--drift-ui-signal)_55%,transparent)] max-[619px]:-left-1.5" />
                        ) : null}
                        <Icon aria-hidden="true" size={16} strokeWidth={1.7} />
                        <span
                          className={classNames(
                            "max-[619px]:sr-only",
                            hideLabels && "sr-only",
                          )}
                        >
                          {item.label}
                        </span>
                      </button>
                    </Tooltip>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <button
          aria-label={hideLabels ? "展开侧边栏" : "收起侧边栏"}
          className="drift-theme-transition mt-2 flex min-h-7 items-center justify-center rounded-md border-0 bg-transparent text-[var(--drift-ui-subtle)] hover:bg-[var(--drift-ui-hover)] hover:text-drift-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drift-signal/45 max-[619px]:hidden"
          onClick={() => onCollapsedChange(!hideLabels)}
          type="button"
        >
          {hideLabels ? (
            <PanelLeftOpen aria-hidden="true" size={14} />
          ) : (
            <PanelLeftClose aria-hidden="true" size={14} />
          )}
        </button>
      </aside>
    </TooltipProvider>
  );
}
