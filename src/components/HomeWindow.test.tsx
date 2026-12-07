import { useState } from "react";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { DEFAULT_APP_CONFIG, type AppConfig } from "../types/config";
import type { RoomSessionSnapshot } from "../types/roomSession";
import { HomeWindow } from "./HomeWindow";
import { TooltipProvider } from "./ui";

const runtime = vi.hoisted(() => ({ sessions: [] as RoomSessionSnapshot[] }));
vi.mock("../hooks/useRoomSessions", () => ({
  useRoomSessions: () => ({ sessions: runtime.sessions, snapshotError: "" }),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => vi.fn()), emitTo: vi.fn() }));
vi.mock("../hooks/useVideoDanmaku", () => ({
  useVideoDanmaku: () => ({ close: vi.fn(), control: vi.fn(), progress: null, snapshot: null }),
}));
const search = vi.hoisted(() => ({ clear: vi.fn(), search: vi.fn() }));
vi.mock("../hooks/useStreamerSearch", () => ({
  useStreamerSearch: () => ({ ...search, candidates: [], isSearching: false, searchError: null }),
}));

afterEach(() => { clearMocks(); vi.clearAllMocks(); });

function setup(anchorName?: string) {
  runtime.sessions = [{
    sessionId: "temp", requestedRoomId: 6, roomId: 7734200,
    anchorName, status: "connected", message: "认证成功",
  }];
  const saved: AppConfig[] = [];
  const open = vi.fn();
  mockIPC((command, args) => {
    if (command === "save_app_config") {
      const config = (args as { config: AppConfig }).config;
      saved.push(config);
      return config;
    }
    if (command === "open_streamer_dialog_window") open(args);
    return 0;
  });
  function Home() {
    const [config, setConfig] = useState<AppConfig>({ ...DEFAULT_APP_CONFIG, savedRooms: [] });
    return <TooltipProvider><HomeWindow config={config} onConfigChange={setConfig} /></TooltipProvider>;
  }
  render(<Home />);
  return { saved, open };
}

test("主界面点击临时加入关注后，保存并显示主播名，连接保持", async () => {
  const user = userEvent.setup();
  const { saved } = setup("临时主播");
  await user.click(screen.getByRole("button", { name: "加入关注 6" }));
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0].savedRooms[0]).toMatchObject({
    roomId: "7734200", displayName: "临时主播", anchorName: "临时主播",
  });
  expect(screen.queryByLabelText("直播临时连接列表")).not.toBeInTheDocument();
  expect(screen.getByText("临时主播")).toBeVisible();
  expect(screen.getByRole("button", { name: "断开房间 7734200" })).toBeVisible();
  expect(screen.queryByText("房间 7734200")).not.toBeInTheDocument();
});

test("主界面缺名时打开补全窗口，临时连接继续保留", async () => {
  const user = userEvent.setup();
  const { saved, open } = setup();
  await user.click(screen.getByRole("button", { name: "加入关注 6" }));
  await waitFor(() => expect(open).toHaveBeenCalledWith({
    savedRoomId: null, draft: { roomId: "7734200", groupIds: [], roomAliases: ["6"] },
  }));
  expect(saved).toEqual([]);
  expect(screen.getByLabelText("直播临时连接列表")).toBeVisible();
});
