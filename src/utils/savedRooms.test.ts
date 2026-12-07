import { describe, expect, it } from "vitest";
import { DEFAULT_APP_CONFIG, MAX_SAVED_ROOMS, type AppConfig, type SavedRoom } from "../types/config";
import { normalizeAnchorName, saveFollowedRoom } from "./savedRooms";

function savedRoom(index: number): SavedRoom {
  return {
    id: `room-${index}`,
    roomId: String(100000 + index),
    displayName: `自定义名称 ${index}`,
    anchorName: `主播 ${index}`,
    groupIds: ["game"],
    order: index - 5,
    isEnabled: false,
    liveState: "live",
    liveTitle: "直播标题",
    liveStartedAt: "2026-12-07T01:00:00.000Z",
    avatarPath: "E:/Test/LiveBell/Data/Avatars/room.jpg",
    updatedAt: "2026-12-06T01:00:00.000Z",
  };
}

function configWithRooms(rooms: SavedRoom[]): AppConfig {
  return { ...DEFAULT_APP_CONFIG, savedRooms: rooms, selectedSavedRoomIds: ["room-1"] };
}

describe("关注保存的共用规则", () => {
  it("保存主播名、规范房间号和有效分组，并把新关注排到最前", () => {
    const existing = savedRoom(1);
    const config = configWithRooms([existing]);
    const next = saveFollowedRoom(config, {
      roomId: "https://live.bilibili.com/blanc/04612373",
      name: "  临时主播  ",
      groupIds: ["game", "不存在的分组", "game", "chat"],
    });

    expect(next.savedRooms[0]).toMatchObject({
      roomId: "4612373",
      displayName: "临时主播",
      anchorName: "临时主播",
      groupIds: ["game", "chat"],
      isEnabled: true,
      liveState: "unknown",
    });
    expect(next.savedRooms[0].id).not.toBe(existing.id);
    expect(next.savedRooms[0].order).toBeLessThan(existing.order);
    expect(next.savedRooms[1]).toBe(existing);
    expect(next.selectedSavedRoomIds).toBe(config.selectedSavedRoomIds);
    expect(next.appearance).toBe(config.appearance);
    expect(next.notification).toBe(config.notification);
    expect(config.savedRooms).toEqual([existing]);
  });

  it.each(["", "   ", "未知", "  未知  "])("缺少有效名称时拒绝保存：%s", (name) => {
    const config = configWithRooms([]);
    expect(() => saveFollowedRoom(config, { roomId: "4612373", name, groupIds: [] }))
      .toThrow("请输入主播名称。");
    expect(config.savedRooms).toEqual([]);
  });

  it("拒绝无效房间号", () => {
    expect(() => saveFollowedRoom(configWithRooms([]), {
      roomId: "不是房间号", name: "主播", groupIds: [],
    })).toThrow("请输入有效房间号或 live.bilibili.com 链接。");
  });

  it("已有同房关注时给出提示并保护用户自定义名称", () => {
    const existing = savedRoom(1);
    const config = configWithRooms([existing]);
    expect(() => saveFollowedRoom(config, {
      roomId: "0100001", name: "重新取得的主播名", groupIds: [],
    })).toThrow("直播间 100001 已经在关注列表里了。");
    expect(config.savedRooms[0]).toBe(existing);
    expect(existing.displayName).toBe("自定义名称 1");
  });

  it("使用会话已知的短号别名阻止重复关注", () => {
    const existing = { ...savedRoom(1), roomId: "6" };
    expect(() => saveFollowedRoom(configWithRooms([existing]), {
      roomId: "7734200", name: "主播", groupIds: [],
      roomAliases: ["https://live.bilibili.com/006", "无效别名"],
    })).toThrow("直播间 7734200 已经在关注列表里了。");
  });

  it("满额时仍优先报告重复，新增其它房间才报告关注上限", () => {
    const config = configWithRooms(Array.from({ length: MAX_SAVED_ROOMS }, (_, index) => savedRoom(index)));
    expect(() => saveFollowedRoom(config, {
      roomId: "100001", name: "主播", groupIds: [],
    })).toThrow("直播间 100001 已经在关注列表里了。");
    expect(() => saveFollowedRoom(config, {
      roomId: "4612373", name: "主播", groupIds: [],
    })).toThrow(`第一版最多支持同时关注 ${MAX_SAVED_ROOMS} 位主播。`);
  });

  it("允许满额列表内编辑自己的名称，并保留头像、状态和提醒设置", () => {
    const config = configWithRooms(Array.from({ length: MAX_SAVED_ROOMS }, (_, index) => savedRoom(index)));
    const existing = config.savedRooms[1];
    const next = saveFollowedRoom(config, {
      roomId: existing.roomId, name: "  手动修改的名称  ",
      editingId: existing.id, groupIds: ["chat"],
    });

    expect(next.savedRooms).toHaveLength(MAX_SAVED_ROOMS);
    expect(next.savedRooms[1]).toEqual({
      ...existing, displayName: "手动修改的名称", anchorName: "手动修改的名称",
      groupIds: ["chat"], updatedAt: expect.any(String),
    });
    expect(next.savedRooms[1].updatedAt).not.toBe(existing.updatedAt);
    expect(next.savedRooms[0]).toBe(config.savedRooms[0]);
    expect(next.selectedSavedRoomIds).toBe(config.selectedSavedRoomIds);
  });

  it("编辑不能改成其它已关注的房间", () => {
    expect(() => saveFollowedRoom(configWithRooms([savedRoom(1), savedRoom(2)]), {
      roomId: "100002", name: "新名字", groupIds: [], editingId: "room-1",
    })).toThrow("直播间 100002 已经在关注列表里了。");
  });

  it("编辑目标被其它窗口删除时明确失败", () => {
    expect(() => saveFollowedRoom(configWithRooms([]), {
      roomId: "4612373", name: "主播", groupIds: [], editingId: "已删除",
    })).toThrow("该关注已被删除，请重新打开主播信息。");
  });
});

it("规范会话姓名时忽略空白和未知", () => {
  expect(normalizeAnchorName("  主播名  ")).toBe("主播名");
  expect(normalizeAnchorName(" 未知 ")).toBeUndefined();
  expect(normalizeAnchorName(null)).toBeUndefined();
  expect(normalizeAnchorName(undefined)).toBeUndefined();
});
