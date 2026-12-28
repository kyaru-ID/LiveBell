import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  DanmakuHistoryDrawer,
  type HistoryMessage,
} from "./DanmakuHistoryDrawer";
import type { RoomSourceOption } from "../types/roomSession";
import { DEFAULT_APP_CONFIG, type AppConfig, type FilterRule } from "../types/config";
import { HistoryBuffer, HISTORY_WINDOW } from "../utils/danmakuHistory";
import { applyFilterConfig } from "../utils/filterRules";

const MESSAGES: HistoryMessage[] = [
  {
    id: "1",
    kind: "danmaku",
    user: "观众 A",
    text: "今天好可爱",
    timestamp: 1,
    sourceRoomId: 6,
    sourceAnchorName: "主播甲",
  },
  {
    id: "2",
    kind: "super_chat",
    user: "长用户名_Official",
    text: "另一条弹幕",
    timestamp: 2,
    sourceRoomId: 7,
    sourceAnchorName: "主播乙",
  },
];

const ROOM_SOURCES: RoomSourceOption[] = [
  { roomId: 6, label: "主播甲 · 6" },
  { roomId: 7, label: "主播乙 · 7" },
];

afterEach(() => {
  clearMocks();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

function mockClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn(writeText) },
  });
}

test("keeps the drawer positioned before the workspace stylesheet lands", () => {
  render(
    <DanmakuHistoryDrawer
      messages={MESSAGES}
      onClose={vi.fn()}
      roomSources={ROOM_SOURCES}
    />,
  );

  expect(screen.getByLabelText("弹幕历史")).toHaveClass(
    "absolute",
    "right-0",
    "grid",
    "w-[296px]",
    "pointer-events-auto",
    "box-border",
  );
});

test("uses shared drawer, search, row and feedback theme tokens", () => {
  render(
    <DanmakuHistoryDrawer
      messages={MESSAGES}
      onClose={vi.fn()}
      roomSources={ROOM_SOURCES}
    />,
  );

  const drawer = screen.getByLabelText("弹幕历史");
  expect(drawer).toHaveClass(
    "drift-theme-transition",
    "border-[var(--drift-ui-border)]",
    "bg-[var(--drift-ui-overlay-drawer)]",
    "text-[var(--drift-ui-ink)]",
  );
  expect(screen.getByRole("searchbox", { name: "搜索弹幕历史" })).toHaveClass(
    "border-[var(--drift-ui-border)]",
    "bg-[var(--drift-ui-overlay-surface)]",
  );
  expect(screen.getByRole("button", { name: "复制 观众 A 的弹幕" })).toHaveClass(
    "drift-theme-transition",
    "border-[var(--drift-ui-overlay-divider)]",
  );
});

test("filters by username or text and preserves empty-result copy", async () => {
  const user = userEvent.setup();
  render(
    <DanmakuHistoryDrawer
      messages={MESSAGES}
      onClose={vi.fn()}
      roomSources={ROOM_SOURCES}
    />,
  );

  await user.type(
    screen.getByRole("searchbox", { name: "搜索弹幕历史" }),
    "可爱",
  );
  expect(screen.getByText("今天好可爱")).toBeVisible();
  expect(screen.queryByText("另一条弹幕")).not.toBeInTheDocument();

  await user.clear(
    screen.getByRole("searchbox", { name: "搜索弹幕历史" }),
  );
  await user.type(
    screen.getByRole("searchbox", { name: "搜索弹幕历史" }),
    "不存在",
  );
  expect(screen.getByText("没有匹配的弹幕")).toBeVisible();
});

test("filters by room before applying search", async () => {
  const user = userEvent.setup();
  render(
    <DanmakuHistoryDrawer
      messages={MESSAGES}
      onClose={vi.fn()}
      roomSources={ROOM_SOURCES}
    />,
  );

  await user.selectOptions(
    screen.getByRole("combobox", { name: "筛选直播间" }),
    "7",
  );
  expect(screen.getByText("另一条弹幕")).toBeVisible();
  expect(screen.queryByText("今天好可爱")).not.toBeInTheDocument();

  await user.type(
    screen.getByRole("searchbox", { name: "搜索弹幕历史" }),
    "另一条",
  );
  expect(screen.getByText("1 条匹配")).toBeVisible();
  expect(screen.getByText("另一条弹幕")).toBeVisible();
});

test("reports clipboard success on the selected row", async () => {
  const user = userEvent.setup();
  mockClipboard(async () => undefined);
  render(
    <DanmakuHistoryDrawer
      messages={MESSAGES}
      onClose={vi.fn()}
      roomSources={ROOM_SOURCES}
    />,
  );

  await user.click(screen.getByRole("button", { name: "复制 观众 A 的弹幕" }));
  expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
    "观众 A: 今天好可爱",
  );
  expect(screen.getByText("已复制")).toBeVisible();
});

test("keeps the list and reports clipboard failure", async () => {
  const user = userEvent.setup();
  mockClipboard(async () => {
    throw new Error("clipboard denied");
  });
  render(
    <DanmakuHistoryDrawer
      messages={MESSAGES}
      onClose={vi.fn()}
      roomSources={ROOM_SOURCES}
    />,
  );

  await user.click(screen.getByRole("button", { name: "复制 观众 A 的弹幕" }));
  expect(await screen.findByText("复制失败")).toBeVisible();
  expect(screen.getByText("今天好可爱")).toBeVisible();
});

test("accepts a stable initial query for development scenarios", () => {
  render(
    <DanmakuHistoryDrawer
      initialQuery="不存在"
      messages={MESSAGES}
      onClose={vi.fn()}
      roomSources={ROOM_SOURCES}
    />,
  );
  expect(screen.getByText("没有匹配的弹幕")).toBeVisible();
});

test("回看万条历史时保留阅读位置，滚到底部后继续跟随最新消息", () => {
  vi.useFakeTimers();
  const buffer = new HistoryBuffer();
  const row = (index: number) => ({ ...MESSAGES[0], id: String(index), text: "弹幕 " + index });
  buffer.append(Array.from({ length: 10_000 }, (_, index) => row(index)));
  const { container } = render(<DanmakuHistoryDrawer feed={buffer.subscribe} roomSources={ROOM_SOURCES} onClose={vi.fn()} />);
  const list = container.querySelector<HTMLDivElement>(".overlay-drawer-scroll")!;
  Object.defineProperties(list, { clientHeight: { value: 280 }, scrollHeight: { value: 560_000 } });
  expect(list.querySelectorAll("button")).toHaveLength(HISTORY_WINDOW);
  expect(screen.getByText("弹幕 9999")).toBeVisible();
  fireEvent.scroll(list, { target: { scrollTop: 280_007 } });
  act(() => { buffer.append([row(10_000)]); vi.advanceTimersByTime(150); });
  expect(list.scrollTop).toBe(280_007 - 56);
  expect(screen.getByText("弹幕 5000")).toBeVisible();
  fireEvent.scroll(list, { target: { scrollTop: 560_000 - 280 } });
  act(() => { buffer.append([row(10_001)]); vi.advanceTimersByTime(150); });
  expect(screen.getByText("弹幕 10001")).toBeVisible();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "弹幕 4000" } });
  expect(screen.getByText("弹幕 4000")).toBeVisible();
  expect(screen.getByText("1 条匹配")).toBeVisible();
});

const sender = { ...MESSAGES[0], senderUid: 12345 };

test("只对有有效 UID 的直播消息显示操作，视频弹幕仍可复制正文", async () => {
  const user = userEvent.setup();
  const messages = [sender, MESSAGES[1], { ...sender, id: "3", senderUid: 0 },
    { ...sender, id: "4", senderUid: Number.MAX_SAFE_INTEGER + 1 }, { ...sender, id: "5", sourceRoomId: undefined },
    { ...sender, id: "6", user: "", text: "视频消息", isVideo: true }];
  render(<DanmakuHistoryDrawer messages={messages} roomSources={ROOM_SOURCES} onClose={vi.fn()} />);
  expect(screen.getAllByRole("button", { name: /管理.*过滤规则/ })).toHaveLength(1);
  await user.click(screen.getByRole("button", { name: "复制视频弹幕" }));
  expect(await navigator.clipboard.readText()).toBe("视频消息");
});

function mockFilterConfig(rules: FilterRule[]) {
  const initial = { ...DEFAULT_APP_CONFIG, filter: { blockedWords: ["已屏蔽词"], rules } };
  let latest = initial;
  const save = vi.fn((config: AppConfig) => config);
  mockIPC((command, payload) => {
    if (command === "load_app_config") return latest;
    if (command === "save_app_config") {
      const { config, baseConfig } = payload as { config: AppConfig; baseConfig: AppConfig };
      expect(baseConfig).toEqual(latest);
      latest = save(config);
      return latest;
    }
    throw new Error(command);
  });
  return { initial, save };
}

test("历史中屏蔽用户后保留房间和查询，重新点击时防止重复或相反的规则", async () => {
  const user = userEvent.setup();
  const { initial, save } = mockFilterConfig([]);
  render(<DanmakuHistoryDrawer messages={[sender, MESSAGES[1]]} roomSources={ROOM_SOURCES} onClose={vi.fn()} />);
  await user.selectOptions(screen.getByLabelText("筛选直播间"), "6");
  await user.type(screen.getByRole("searchbox"), "可爱");
  const trigger = screen.getByLabelText("管理 观众 A 的过滤规则");
  await user.click(trigger);
  expect(screen.getByRole("searchbox")).toBeDisabled();
  expect(screen.getByText("UID 12345")).toBeVisible();
  await user.click(screen.getByText("屏蔽用户"));
  expect(screen.getByRole("status")).toHaveTextContent("已添加屏蔽规则");
  const saved = save.mock.calls[0][0];
  expect(saved.filter.blockedWords).toEqual(initial.filter.blockedWords);
  expect(initial.filter.rules).toEqual([]);
  expect(applyFilterConfig(sender, saved.filter).visible).toBe(false);
  expect(applyFilterConfig({ ...sender, senderUid: 11 }, saved.filter).visible).toBe(true);
  await user.click(screen.getByText("返回历史"));
  expect(trigger).toHaveFocus();
  expect(screen.getByLabelText("筛选直播间")).toHaveValue("6");
  expect(screen.getByRole("searchbox")).toHaveValue("可爱");
  await user.click(trigger);
  await user.click(screen.getByText("本地关注"));
  expect(screen.getByRole("status")).toHaveTextContent("已有相反的 UID 规则");
  await user.click(screen.getByText("屏蔽用户"));
  expect(screen.getByRole("status")).toHaveTextContent("无需重复添加");
  expect(save).toHaveBeenCalledOnce();
});

test("保存失败后可以重试，重新启用本地关注时沿用旧规则的名称和颜色", async () => {
  const user = userEvent.setup();
  const rule: FilterRule = { id: "kept", target: "senderUid", operator: "equals", value: " 12345 ",
    name: "常看观众", enabled: false, action: "highlight", highlightColor: "#b92875" };
  const { save } = mockFilterConfig([rule]);
  save.mockImplementationOnce(() => { throw new Error("保存失败"); });
  render(<DanmakuHistoryDrawer messages={[sender]} roomSources={ROOM_SOURCES} onClose={vi.fn()} />);
  const trigger = screen.getByLabelText("管理 观众 A 的过滤规则");
  await user.click(trigger);
  await user.keyboard("{Escape}");
  expect(trigger).toHaveFocus();
  await user.click(trigger);
  await user.click(screen.getByText("本地关注"));
  expect(screen.getByRole("status")).toHaveTextContent("保存失败");
  await user.click(screen.getByText("本地关注"));
  expect(screen.getByRole("status")).toHaveTextContent("已重新启用关注高亮规则");
  const saved = save.mock.calls[1][0];
  expect(saved.filter.rules).toEqual([{ ...rule, enabled: true }]);
  expect(applyFilterConfig(sender, saved.filter).highlight?.followColor).toBe("#b92875");
});
