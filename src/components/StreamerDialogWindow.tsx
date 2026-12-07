import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useStreamerSearch } from "../hooks/useStreamerSearch";
import type { AppConfig } from "../types/config";
import {
  STREAMER_NOT_FOUND_HINT,
  type StreamerCandidate,
  type StreamerDialogTarget,
} from "../types/streamer";
import { roomIdFromInput } from "../utils/roomId";
import { saveFollowedRoom } from "../utils/savedRooms";
import { Button, Input } from "./ui";
import { StatusBanner } from "./control/settings-ui";
import { StreamerCandidateList } from "./StreamerCandidateList";

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 「主播信息」独立窗口：对齐 C# Views/StreamerDialog.xaml。
 * 新增和编辑共用；窗口内可搜主播名、填房间号/直播间链接、勾选分组，编辑时还能删除。
 */
export function StreamerDialogWindow() {
  const nameInputRef = useRef<HTMLInputElement>(null);
  const targetVersionRef = useRef(0);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [roomInput, setRoomInput] = useState("");
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [draftRoomId, setDraftRoomId] = useState<string | null>(null);
  const [roomAliases, setRoomAliases] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { candidates, clear, isSearching, search, searchError } =
    useStreamerSearch();

  const roomId = roomIdFromInput(roomInput);
  const groups = config?.savedRoomGroups ?? [];

  const loadConfig = useCallback(async () => {
    try {
      const loaded = await invoke<AppConfig>("load_app_config");
      setConfig(loaded);
      return loaded;
    } catch (loadError) {
      setError(errorMessage(loadError));
      return null;
    }
  }, []);

  const applyTarget = useCallback(
    (target: StreamerDialogTarget | null, loaded: AppConfig | null) => {
      setConfirmDelete(false);
      setError(null);
      clear();
      const savedRoomId = target?.savedRoomId;
      const room =
        savedRoomId && loaded
          ? loaded.savedRooms.find((candidate) => candidate.id === savedRoomId)
          : undefined;
      if (room) {
        setEditingId(room.id);
        setName(room.displayName);
        setRoomInput(room.roomId);
        setGroupIds(room.groupIds);
        setDraftRoomId(null);
        setRoomAliases([]);
        return;
      }
      setEditingId(null);
      setName(target?.draft?.name?.trim() ?? "");
      setRoomInput(target?.draft?.roomId ?? "");
      setGroupIds(target?.draft?.groupIds ?? []);
      setDraftRoomId(roomIdFromInput(target?.draft?.roomId ?? ""));
      setRoomAliases(target?.draft?.roomAliases ?? []);
    },
    [clear],
  );

  function focusName() {
    window.setTimeout(() => {
      nameInputRef.current?.focus();
      nameInputRef.current?.select();
    }, 40);
  }

  useEffect(() => {
    let disposed = false;
    // 窗口可能是刚建出来的，事件已经发过了，所以先主动取一次待处理目标。
    void (async () => {
      const version = ++targetVersionRef.current;
      const loaded = await loadConfig();
      const pending = await invoke<StreamerDialogTarget>(
        "streamer_dialog_target",
      ).catch(() => null);
      if (disposed || version !== targetVersionRef.current) {
        return;
      }
      applyTarget(pending, loaded);
      focusName();
    })();

    const unlisten = listen<StreamerDialogTarget>(
      "streamer-dialog-opened",
      (event) => {
        const target = event.payload;
        const version = ++targetVersionRef.current;
        void (async () => {
          const loaded = await loadConfig();
          if (disposed || version !== targetVersionRef.current) {
            return;
          }
          applyTarget(target, loaded);
          focusName();
        })();
      },
    );

    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        void hideWindow();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      disposed = true;
      window.removeEventListener("keydown", handleKeyDown);
      void unlisten.then((unlistenFn) => unlistenFn());
    };
  }, [applyTarget, loadConfig]);

  // 输入里明显是房间号/直播间链接时不搜主播，省一次接口调用。
  useEffect(() => {
    if (!name.trim() || roomIdFromInput(name)) {
      clear();
      return;
    }
    search(name);
  }, [clear, name, search]);

  async function hideWindow() {
    try {
      await invoke("hide_streamer_dialog_window");
    } catch (hideError) {
      setError(errorMessage(hideError));
    }
  }

  /** 点了候选主播：填名字和房间号（与 C# StreamerDialog.SelectCandidate 一致）。 */
  function selectCandidate(candidate: StreamerCandidate) {
    setName(candidate.name);
    if (candidate.roomId && candidate.roomId > 0) {
      setRoomInput(String(candidate.roomId));
      setError(null);
    } else {
      setRoomInput("");
      setError("该用户暂未开通直播间。");
    }
    clear();
  }

  function hintText() {
    if (searchError) {
      return `搜索主播失败：${searchError}`;
    }
    if (isSearching) {
      return "正在搜索主播…";
    }
    if (candidates.length > 0) {
      return `搜到 ${candidates.length} 个主播，按回车选第一个`;
    }
    if (name.trim() && !roomId) {
      return STREAMER_NOT_FOUND_HINT;
    }
    return "";
  }

  async function save() {
    if (isSaving) {
      return;
    }

    setIsSaving(true);
    setError(null);
    try {
      const loaded = await invoke<AppConfig>("load_app_config");
      const nextConfig = saveFollowedRoom(loaded, {
        roomId: roomInput,
        name,
        groupIds,
        editingId: editingId ?? undefined,
        // 别名只属于预填的房间；用户换成其它房间后不能继续沿用。
        roomAliases: roomId === draftRoomId ? roomAliases : undefined,
      });
      const saved = await invoke<AppConfig>("save_app_config", {
        config: nextConfig,
        baseConfig: loaded,
      });
      setConfig(saved);
      await invoke("hide_streamer_dialog_window");
    } catch (saveError) {
      setError(errorMessage(saveError));
    } finally {
      setIsSaving(false);
    }
  }

  async function removeRoom() {
    if (!editingId) {
      return;
    }

    setIsSaving(true);
    setError(null);
    try {
      const loaded = await invoke<AppConfig>("load_app_config");
      const saved = await invoke<AppConfig>("save_app_config", {
        baseConfig: loaded,
        config: {
          ...loaded,
          savedRooms: loaded.savedRooms.filter((room) => room.id !== editingId),
          selectedSavedRoomIds: loaded.selectedSavedRoomIds.filter(
            (roomId) => roomId !== editingId,
          ),
        },
      });
      setConfig(saved);
      await invoke("hide_streamer_dialog_window");
    } catch (removeError) {
      setError(errorMessage(removeError));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <main className="drift-theme-transition box-border flex h-screen w-screen flex-col gap-3 bg-[var(--drift-ui-surface)] p-4 text-[var(--drift-ui-ink)]">
      <div className="grid gap-1">
        <h1 className="text-sm font-semibold">
          {editingId ? "编辑主播" : "添加主播"}
        </h1>
        <p className="text-[11px] text-[var(--drift-ui-muted)]">
          输入主播名可以搜 B 站，也可以直接填房间号或直播间链接。
        </p>
      </div>

      <div className="relative grid gap-2">
        <label
          className="text-[11px] text-[var(--drift-ui-muted)]"
          htmlFor="streamer-name"
        >
          主播名称（可直接搜索）
        </label>
        <Input
          aria-label="主播名称"
          autoFocus
          id="streamer-name"
          onChange={(event) => setName(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) {
              return;
            }
            if (!roomIdFromInput(name) && candidates.length > 0) {
              event.preventDefault();
              selectCandidate(candidates[0]);
            }
          }}
          placeholder="输入主播名搜索"
          ref={nameInputRef}
          value={name}
        />
        <StreamerCandidateList
          candidates={roomIdFromInput(name) ? [] : candidates}
          onSelect={selectCandidate}
        />
      </div>

      <div className="grid gap-2">
        <label
          className="text-[11px] text-[var(--drift-ui-muted)]"
          htmlFor="streamer-room"
        >
          房间号或直播间链接
        </label>
        <Input
          aria-label="房间号或直播间链接"
          id="streamer-room"
          onChange={(event) => setRoomInput(event.currentTarget.value)}
          placeholder="房间号或直播间链接"
          value={roomInput}
        />
        <span className="min-h-[16px] text-[11px] text-[var(--drift-ui-ink-soft)]">
          {hintText()}
        </span>
      </div>

      <div className="grid min-h-0 gap-2">
        <span className="text-[11px] text-[var(--drift-ui-muted)]">
          分组（可多选，都不选就是未分组）
        </span>
        <div className="flex max-h-[132px] min-h-[44px] flex-wrap content-start gap-1 overflow-y-auto rounded-xl border border-drift-line bg-[var(--drift-ui-surface-soft)] p-2">
          {groups.length === 0 ? (
            <span className="text-[11px] text-[var(--drift-ui-muted)]">
              还没有分组
            </span>
          ) : (
            groups.map((group) => {
              const selected = groupIds.includes(group.id);
              return (
                <button
                  aria-label={`选择分组 ${group.name}`}
                  aria-pressed={selected}
                  className={
                    selected
                      ? "drift-theme-transition rounded-full border border-drift-signal bg-drift-raised px-2 py-0.5 text-[11px] font-semibold text-drift-ink"
                      : "drift-theme-transition rounded-full border border-drift-line px-2 py-0.5 text-[11px] font-semibold text-[var(--drift-ui-muted)]"
                  }
                  key={group.id}
                  onClick={() =>
                    setGroupIds((current) =>
                      current.includes(group.id)
                        ? current.filter((groupId) => groupId !== group.id)
                        : [...current, group.id],
                    )
                  }
                  type="button"
                >
                  {group.name}
                </button>
              );
            })
          )}
        </div>
      </div>

      {error ? (
        <StatusBanner description={error} title="保存失败" tone="danger" />
      ) : null}

      {confirmDelete ? (
        <StatusBanner
          actions={
            <div className="flex gap-2">
              <Button onClick={() => setConfirmDelete(false)} size="sm">
                取消
              </Button>
              <Button
                disabled={isSaving}
                onClick={() => void removeRoom()}
                size="sm"
                variant="danger"
              >
                确认删除
              </Button>
            </div>
          }
          description="删除后不再监听这位主播，分组里的其它主播不受影响。"
          title="确定删除这个关注？"
          tone="warning"
        />
      ) : null}

      <div className="mt-auto flex items-center gap-2">
        {editingId ? (
          <Button
            disabled={isSaving}
            onClick={() => setConfirmDelete(true)}
            variant="danger"
          >
            删除
          </Button>
        ) : null}
        <span className="flex-1" />
        <Button onClick={() => void hideWindow()}>取消</Button>
        {/* 对齐 C# 老版：按钮可点，缺什么就在下方横幅里说清楚，避免用户干瞪眼。 */}
        <Button
          disabled={isSaving}
          onClick={() => void save()}
          variant="primary"
        >
          {isSaving ? "保存中…" : "保存"}
        </Button>
      </div>
    </main>
  );
}
