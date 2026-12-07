import {
  MAX_SAVED_ROOMS,
  dedupeSavedRoomGroupIds,
  type AppConfig,
  type SavedRoom,
} from "../types/config";
import { roomIdFromInput } from "./roomId";

export type SaveFollowedRoomInput = {
  roomId: string;
  name: string;
  groupIds: string[];
  editingId?: string;
  /** 同一会话的请求号等已知别名，用于短号和真实房间号之间的判重。 */
  roomAliases?: string[];
};

/** 会话尚未取得主播名时，不把空白或「未知」当作可保存的名称。 */
export function normalizeAnchorName(value?: string | null): string | undefined {
  const name = value?.trim();
  return name && name !== "未知" ? name : undefined;
}

/** 添加主播和临时加入关注共用的校验及记录构造；由调用方负责持久化。 */
export function saveFollowedRoom(
  config: AppConfig,
  input: SaveFollowedRoomInput,
): AppConfig {
  const name = normalizeAnchorName(input.name);
  if (!name) {
    throw new Error("请输入主播名称。");
  }

  const roomId = roomIdFromInput(input.roomId);
  if (!roomId) {
    throw new Error("请输入有效房间号或 live.bilibili.com 链接。");
  }

  const editingRoom =
    input.editingId === undefined
      ? undefined
      : config.savedRooms.find((room) => room.id === input.editingId);
  if (input.editingId !== undefined && !editingRoom) {
    throw new Error("该关注已被删除，请重新打开主播信息。");
  }

  const matchingRoomIds = new Set([roomId]);
  for (const alias of input.roomAliases ?? []) {
    const normalized = roomIdFromInput(alias);
    if (normalized) {
      matchingRoomIds.add(normalized);
    }
  }
  const duplicated = config.savedRooms.some((room) => {
    const existingRoomId = roomIdFromInput(room.roomId);
    return (
      room.id !== input.editingId &&
      existingRoomId !== null &&
      matchingRoomIds.has(existingRoomId)
    );
  });
  if (duplicated) {
    throw new Error(`直播间 ${roomId} 已经在关注列表里了。`);
  }
  if (!editingRoom && config.savedRooms.length >= MAX_SAVED_ROOMS) {
    throw new Error(`第一版最多支持同时关注 ${MAX_SAVED_ROOMS} 位主播。`);
  }

  const groupIds = dedupeSavedRoomGroupIds(
    input.groupIds,
    new Set(config.savedRoomGroups.map((group) => group.id)),
  );
  const updatedAt = new Date().toISOString();
  const savedRooms: SavedRoom[] = editingRoom
    ? config.savedRooms.map((room) =>
        room.id === editingRoom.id
          ? {
              ...room,
              roomId,
              displayName: name,
              anchorName: name,
              groupIds,
              updatedAt,
            }
          : room,
      )
    : [
        {
          id: createSavedRoomId(),
          roomId,
          displayName: name,
          anchorName: name,
          groupIds,
          order:
            config.savedRooms.reduce((min, room) => Math.min(min, room.order), 0) - 1,
          isEnabled: true,
          liveState: "unknown",
          updatedAt,
        },
        ...config.savedRooms,
      ];

  return { ...config, savedRooms };
}

function createSavedRoomId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `room-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
