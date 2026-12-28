import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { HistoryBuffer, type HistoryFeed, type HistoryMessage } from "../utils/danmakuHistory";
import { RenderPerformance, type RenderLoad } from "../utils/renderPerformance";
import { createDanmakuMeasure } from "../utils/danmakuMeasure";
import { useMockDanmaku } from "./useMockDanmaku";
import type { AppConfig } from "../types/config";
import type {
  DanmakuItem,
  LiveMessage,
  QueuedLiveMessage,
  VerticalChatItem,
} from "../types/danmaku";
import {
  isNetworkSessionActive,
  isSourceActive,
  type DanmakuRoomBatch,
  type RoomSourceOption,
  type RoomSessionSnapshot,
} from "../types/roomSession";
import type { VerticalFlowStatus } from "../types/verticalFlow";
import {
  calcDensityLimits,
  DANMAKU_FLUSH_INTERVAL_MS,
  createLiveMotion,
  nextLiveTrack,
  trackReadyTimes,
  TRACK_HEIGHT,
  type LiveFlight,
  isProtectedMessage,
  isMessageTypeVisible,
  MAX_PENDING_QUEUE,
  MAX_REQUEUE_LATENCY_MS,
} from "../utils/danmakuRuntime";
import {
  appendScopedStats,
  updateScopedOnline,
  buildScopedStatsSnapshots,
  createEmptyScopedStatsSnapshots,
  createScopedStatsState,
  type DanmakuStatsSnapshot,
  type ScopedStatsSnapshots,
} from "../utils/danmakuStats";
import { applyFilterConfig } from "../utils/filterRules";
import { useVerticalChatRuntime } from "./useVerticalChatRuntime";

const STATS_REFRESH_INTERVAL_MS = 1000;
const ROOM_SOURCE_COLOR_COUNT = 5;
/**
 * 视频弹幕：消息时间戳比当前播放位置早超过这个量，就认定是拖动后的回填弹幕，
 * 用负的动画延迟让它直接出现在屏幕中段。正常播放时两者相差不到一个 tick。
 */
const VIDEO_BACKFILL_THRESHOLD_MS = 300;

type SourcedLiveMessage = LiveMessage &
  Pick<
    QueuedLiveMessage,
    | "sourceLabel"
    | "sourceColorIndex"
    | "sourceSessionId"
    | "sourceRoomId"
    | "sourceAnchorName"
    | "sourceFanMedalName"
  >;

function createShuffledSourceColorOrder() {
  const order = Array.from(
    { length: ROOM_SOURCE_COLOR_COUNT },
    (_, index) => index,
  );
  for (let index = order.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [order[index], order[swapIndex]] = [order[swapIndex], order[index]];
  }
  return order;
}

function syncSourceColorAssignments(
  assignments: Map<string, number>,
  colorOrder: number[],
  sessions: RoomSessionSnapshot[],
) {
  const activeSessions = sessions.filter((session) =>
    isSourceActive(session.status),
  );
  const activeSessionIds = new Set(
    activeSessions.map((session) => session.sessionId),
  );
  for (const sessionId of assignments.keys()) {
    if (!activeSessionIds.has(sessionId)) {
      assignments.delete(sessionId);
    }
  }

  const usedColors = new Set(assignments.values());
  for (const session of activeSessions) {
    if (assignments.has(session.sessionId)) {
      continue;
    }
    const colorIndex = colorOrder.find((color) => !usedColors.has(color));
    if (colorIndex === undefined) {
      continue;
    }
    assignments.set(session.sessionId, colorIndex);
    usedColors.add(colorIndex);
  }
}

function sourceColorMapsEqual(
  left: Map<string, number>,
  right: Map<string, number>,
) {
  if (left.size !== right.size) {
    return false;
  }
  for (const [sessionId, colorIndex] of left) {
    if (right.get(sessionId) !== colorIndex) {
      return false;
    }
  }
  return true;
}

type UseDanmakuRuntimeParams = {
  config: AppConfig;
  roomSessions: RoomSessionSnapshot[];
  roomSessionsReady?: boolean;
  onlineBySession?: ReadonlyMap<string, { roomId: number; online: number }>;
  /** 视频弹幕会话进行中：它没有直播间会话，但同样需要跑渲染循环。 */
  videoActive?: boolean;
  /** 视频暂停中：不再从队列取新弹幕（屏幕上的弹幕由 CSS 动画冻结）。 */
  videoPaused?: boolean;
  /** 视频当前播放位置（ms），用来判断一条批次里的弹幕是不是 seek 回填的。 */
  videoPositionMs?: number;
  /** 每次拖动 / 跳转递增，用来清掉旧时间点还留在屏幕上的弹幕。 */
  videoSeekToken?: number;
  trackCount: number;
  windowLabel: string;
};

export type UseDanmakuRuntimeResult = ReturnType<typeof useMockDanmaku> & {
  mockEnabled: boolean;
  clearLiveMessageState: () => void;
  enqueueLiveBatch: (batch: DanmakuRoomBatch) => void;
  historySnapshot: HistoryMessage[];
  historyFeed: HistoryFeed;
  metrics: RenderPerformance;
  readRenderLoad: () => RenderLoad;
  startDanmakuItem: (id: string, width: number, height: number, elapsed?: number) => void;
  items: DanmakuItem[];
  messageFlow: AppConfig["appearance"]["messageFlow"];
  pruneVerticalItems: (itemIds: string[]) => void;
  removeDanmakuItem: (itemId: string) => void;
  roomSources: RoomSourceOption[];
  sourceColorBySession: Map<string, number>;
  setShowStats: Dispatch<SetStateAction<boolean>>;
  setShowHistory: Dispatch<SetStateAction<boolean>>;
  showHistory: boolean;
  showStats: boolean;
  statsSnapshot: DanmakuStatsSnapshot;
  statsSnapshots: ScopedStatsSnapshots;
  verticalFlowStatus: VerticalFlowStatus;
  verticalItems: VerticalChatItem[];
};

export function useDanmakuRuntime({
  config,
  roomSessions,
  roomSessionsReady = true,
  onlineBySession,
  videoActive = false,
  videoPaused = false,
  videoPositionMs = 0,
  videoSeekToken = 0,
  trackCount,
  windowLabel,
}: UseDanmakuRuntimeParams): UseDanmakuRuntimeResult {
  const configRef = useRef<AppConfig>(config);
  const [liveItems, setLiveItems] = useState<DanmakuItem[]>([]);
  const liveItemsRef = useRef<DanmakuItem[]>([]);
  const pendingMessagesRef = useRef<QueuedLiveMessage[]>([]);
  const priorityMessagesRef = useRef<QueuedLiveMessage[]>([]);
  const flights = useRef(new Map<string, LiveFlight>());
  const [metrics] = useState(() => new RenderPerformance());
  const measure = useMemo(() => createDanmakuMeasure(config.appearance.fontFamily), [config.appearance.fontFamily]);
  const sessionsRef = useRef(new Map<string, RoomSessionSnapshot>());
  const sourceColorIndexBySessionRef = useRef(new Map<string, number>());
  const sourceColorOrderRef = useRef<number[] | null>(null);
  if (sourceColorOrderRef.current === null) {
    sourceColorOrderRef.current = createShuffledSourceColorOrder();
  }
  const roomSessionsReadyRef = useRef(roomSessionsReady);
  const hadNetworkActiveSessionRef = useRef(false);
  const bufferedBatchesRef = useRef<DanmakuRoomBatch[]>([]);
  // 播放位置每 200ms 变一次，走 ref 传给批次处理，避免刷新循环的 effect 反复重建。
  const videoPositionRef = useRef(videoPositionMs);
  const videoPauseStartedRef = useRef<number | null>(null);
  videoPositionRef.current = videoPositionMs;
  const pausedRulesBySessionRef = useRef(new Map<string, Set<string>>());
  const roomSourcesRef = useRef(new Map<number, RoomSourceOption>());
  const displaySequenceRef = useRef(0);
  const sequenceRef = useRef(0);
  const [history] = useState(() => new HistoryBuffer());
  const [scopedStatsStateRef] = useState(() => ({ current: createScopedStatsState(Date.now()) }));
  const [roomSources, setRoomSources] = useState<RoomSourceOption[]>([]);
  // 会话 → 来源色号：同接徽章的圆点要和弹幕来源标签同一个颜色。
  const [sourceColorBySession, setSourceColorBySession] = useState<
    Map<string, number>
  >(() => new Map());
  const [statsSnapshots, setStatsSnapshots] = useState(() =>
    createEmptyScopedStatsSnapshots(Date.now()),
  );
  const [showHistory, setShowHistory] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const mockEnabled = windowLabel === "main" && config.mockPanelEnabled && !videoActive &&
    !roomSessions.some(session => isNetworkSessionActive(session.status));
  const simulation = useMockDanmaku(mockEnabled, acceptMessages, clearLiveMessageState, clearDisplay);

  const densityLimits = useMemo(
    () => calcDensityLimits(config.appearance.density, trackCount),
    [config.appearance.density, trackCount],
  );
  // 直播会话或视频弹幕会话，任意一个在跑就要继续渲染弹幕。
  const hasLiveRoom = roomSessions.some(
    (session) => session.status === "connected" || session.status === "reconnecting",
  );
  const hasLiveSource = videoActive || hasLiveRoom;
  const items = liveItems;
  const messageFlow = config.appearance.messageFlow;
  const verticalRuntime = useVerticalChatRuntime({
    metrics,
    videoPaused,
    active:
      windowLabel === "main" &&
      messageFlow === "vertical" &&
      (hasLiveSource || mockEnabled),
    density: config.appearance.density,
    policy: config.appearance.verticalOverflowPolicy,
  });
  const verticalItems = verticalRuntime.items;

  function clearHorizontalDisplayState() {
    pendingMessagesRef.current = [];
    priorityMessagesRef.current = [];
    flights.current.clear();
    sequenceRef.current = 0;
    liveItemsRef.current = [];
    setLiveItems([]);
  }

  // 拖动进度条后清掉旧时间点的弹幕，但留着已经带上偏移量的回填弹幕。
  function clearVideoDisplayForSeek() {
    const keepBackfill = (message: QueuedLiveMessage) =>
      !message.isVideo || (message.videoOffsetMs ?? 0) > 0;
    pendingMessagesRef.current =
      pendingMessagesRef.current.filter(keepBackfill);
    priorityMessagesRef.current =
      priorityMessagesRef.current.filter(keepBackfill);
    for (const item of liveItemsRef.current) {
      if (item.isVideo && !item.videoOffsetMs) flights.current.delete(item.id);
    }
    const keptItems = liveItemsRef.current.filter(
      (item) => !item.isVideo || (item.videoOffsetMs ?? 0) > 0,
    );
    liveItemsRef.current = keptItems;
    setLiveItems(keptItems);
  }

  function clearDisplay() {
    clearHorizontalDisplayState();
    verticalRuntime.clear();
  }

  function clearLiveMessageState() {
    clearDisplay();
    pausedRulesBySessionRef.current.clear();
    roomSourcesRef.current = new Map();
    history.clear();
    resetStats();
    setRoomSources([]);
  }

  function resetStats() {
    const now = Date.now();
    scopedStatsStateRef.current = createScopedStatsState(now);
    setStatsSnapshots(createEmptyScopedStatsSnapshots(now));
  }

  function filterMessages(messages: SourcedLiveMessage[]) {
    const counts = metrics.pipeline;
    counts.received += messages.length;
    const accepted: QueuedLiveMessage[] = [];
    const newlyPausedRuleIdsBySession = new Map<
      string,
      { roomId: number; ruleIds: Set<string> }
    >();
    const now = Date.now();

    for (const message of messages) {
      const currentConfig = configRef.current;
      if (!isMessageTypeVisible(message, currentConfig)) {
        counts.byType++;
        continue;
      }

      const pausedFanMedalRuleIds = message.sourceSessionId
        ? (pausedRulesBySessionRef.current.get(message.sourceSessionId) ?? new Set())
        : new Set<string>();
      const decision = applyFilterConfig(message, currentConfig.filter, {
        pausedFanMedalRuleIds,
        counts,
      });
      for (const ruleId of decision.pauseFanMedalRuleIds) {
        if (
          message.sourceSessionId &&
          message.sourceRoomId &&
          !pausedFanMedalRuleIds.has(ruleId)
        ) {
          pausedFanMedalRuleIds.add(ruleId);
          pausedRulesBySessionRef.current.set(
            message.sourceSessionId,
            pausedFanMedalRuleIds,
          );
          const paused = newlyPausedRuleIdsBySession.get(
            message.sourceSessionId,
          ) ?? { roomId: message.sourceRoomId, ruleIds: new Set<string>() };
          paused.ruleIds.add(ruleId);
          newlyPausedRuleIdsBySession.set(
            message.sourceSessionId,
            paused,
          );
        }
      }
      if (!decision.visible) {
        continue;
      }

      accepted.push({
        ...message,
        attempts: 0,
        followedUser: decision.followedUser,
        highlighted: decision.highlighted,
        highlight: decision.highlight,
        queuedAt: now,
      });
    }

    for (const [sessionId, { roomId, ruleIds }] of newlyPausedRuleIdsBySession) {
      void invoke("pause_fan_medal_rules_for_session", {
        sessionId,
        roomId,
        ruleIds: [...ruleIds],
      }).catch(() => {
        console.warn("Failed to report paused fan medal filter rules.");
      });
    }

    counts.accepted += accepted.length;
    return accepted;
  }

  function recordMessages(messages: QueuedLiveMessage[]) {
    // 历史和趋势共用一个接收时间，分钟交界处也能由图表定位到原消息。
    const timestamp = Date.now();
    appendScopedStats(scopedStatsStateRef.current, messages, timestamp);
    history.append(messages.map(msg => ({
      id: msg.id, kind: msg.kind, sourceAnchorName: msg.sourceAnchorName, isVideo: msg.isVideo,
      sourceFanMedalName: msg.sourceFanMedalName, sourceRoomId: msg.sourceRoomId,
      user: msg.user, senderUid: msg.senderUid, text: msg.text, timestamp,
      giftCount: msg.giftCount, giftName: msg.giftName, guardLevel: msg.guardLevel,
      superChatPrice: msg.superChatPrice,
    })));
  }

  function refreshStatsSnapshot() {
    setStatsSnapshots(buildScopedStatsSnapshots(scopedStatsStateRef.current));
  }

  function registerRoomSources(messages: QueuedLiveMessage[]) {
    let changed = false;

    for (const message of messages) {
      if (typeof message.sourceRoomId !== "number") {
        continue;
      }

      const anchorName = message.sourceAnchorName?.trim();
      const nextOption = {
        roomId: message.sourceRoomId,
        label: anchorName ? `${anchorName} · ${message.sourceRoomId}` : `${message.sourceRoomId}`,
      };
      const previousOption = roomSourcesRef.current.get(message.sourceRoomId);
      if (previousOption?.label === nextOption.label) {
        continue;
      }

      roomSourcesRef.current.set(message.sourceRoomId, nextOption);
      changed = true;
    }

    if (changed) {
      setRoomSources(
        [...roomSourcesRef.current.values()].sort((left, right) => left.roomId - right.roomId),
      );
    }
  }

  function enqueueMessages(messages: QueuedLiveMessage[]) {
    for (const message of messages) {
      if (isProtectedMessage(message)) {
        priorityMessagesRef.current.push(message);
      } else {
        pendingMessagesRef.current.push(message);
      }
    }
    trimPendingMessages();
  }

  function trimPendingMessages() {
    const excess = pendingMessagesRef.current.length - MAX_PENDING_QUEUE;
    if (excess > 0) {
      metrics.drop(excess);
      pendingMessagesRef.current.splice(0, excess);
    }
  }

  function dropExpiredPendingMessages(now: number) {
    const prior = pendingMessagesRef.current.length;
    if (!prior) return;
    pendingMessagesRef.current = pendingMessagesRef.current.filter(
      (message) => (videoPaused && message.isVideo) || now - message.queuedAt < MAX_REQUEUE_LATENCY_MS,
    );
    metrics.drop(prior - pendingMessagesRef.current.length);
  }

  function takePendingMessages(limit: number) {
    const takeEligible = (queue: QueuedLiveMessage[], count: number) => {
      const result: QueuedLiveMessage[] = [];
      for (let index = 0; index < queue.length && result.length < count;) {
        if (videoPaused && queue[index].isVideo) { index += 1; continue; }
        result.push(...queue.splice(index, 1));
      }
      return result;
    };
    const priorityMessages = takeEligible(priorityMessagesRef.current, limit);
    if (priorityMessages.length >= limit) {
      return priorityMessages;
    }

    return priorityMessages.concat(
      takeEligible(pendingMessagesRef.current, limit - priorityMessages.length),
    );
  }

  function requeueDelayedMessages(messages: QueuedLiveMessage[]) {
    const delayedPriorityMessages: QueuedLiveMessage[] = [];
    const delayedNormalMessages: QueuedLiveMessage[] = [];

    for (const message of messages) {
      if (isProtectedMessage(message)) {
        delayedPriorityMessages.push(message);
      } else {
        delayedNormalMessages.push(message);
      }
    }

    if (delayedPriorityMessages.length > 0) {
      priorityMessagesRef.current.unshift(...delayedPriorityMessages);
    }
    if (delayedNormalMessages.length > 0) {
      pendingMessagesRef.current.unshift(...delayedNormalMessages);
      trimPendingMessages();
    }
  }

  function acceptLiveBatch(batch: DanmakuRoomBatch) {
    // 视频弹幕没有直播间会话：后端按时间轴推进，用 sourceKind = "video" 标记。
    // 这里只做 id 去重和来源标注，其余（过滤 / 录制 / 垂直流 / 统计）走同一条管线。
    if (batch.sourceKind === "video") {
      // seek 之后后端会立刻回填「目标位置之前 5 秒」的弹幕，这些消息的时间戳
      // 比当前播放位置早得多；标记成回填后由刷屏循环给负的动画延迟。
      const currentPosition = videoPositionRef.current;
      acceptMessages(
        batch.messages.map((message) => {
          const offset =
            typeof message.timestamp === "number"
              ? currentPosition - message.timestamp
              : 0;
          return {
            ...message,
            id:
              batch.sessionId +
              ":" +
              message.id +
              ":" +
              displaySequenceRef.current++,
            sourceSessionId: batch.sessionId,
            isVideo: true,
            sourceAnchorName: batch.anchorName,
            videoOffsetMs:
              offset > VIDEO_BACKFILL_THRESHOLD_MS ? offset : undefined,
          };
        }),
      );
      return;
    }

    const session = sessionsRef.current.get(batch.sessionId);
    if (
      !session ||
      session.roomId !== batch.roomId ||
      (session.status !== "connected" && session.status !== "reconnecting") ||
      batch.messages.some((message) => message.roomId !== batch.roomId)
    ) {
      return;
    }

    const sourceFanMedalName = batch.fanMedalName?.trim();
    const sourceLabel =
      batch.activeSourceCount >= 2 && sourceFanMedalName
        ? sourceFanMedalName
        : undefined;
    const sourceColorIndex = sourceLabel
      ? sourceColorIndexBySessionRef.current.get(batch.sessionId)
      : undefined;
    acceptMessages(
      batch.messages.map((message) => ({
        ...message,
        id: `${batch.sessionId}:${message.id}:${displaySequenceRef.current++}`,
        sourceLabel,
        sourceColorIndex,
        sourceSessionId: batch.sessionId,
        sourceRoomId: batch.roomId,
        sourceAnchorName: batch.anchorName,
        sourceFanMedalName: batch.fanMedalName,
      })),
    );
  }

  function enqueueLiveBatch(batch: DanmakuRoomBatch) {
    if (!roomSessionsReadyRef.current) {
      if (bufferedBatchesRef.current.length >= 64) {
        bufferedBatchesRef.current.shift();
      }
      bufferedBatchesRef.current.push(batch);
      return;
    }
    acceptLiveBatch(batch);
  }

  function routeToDisplayScheduler(messages: QueuedLiveMessage[]) {
    if (configRef.current.appearance.messageFlow === "vertical") {
      verticalRuntime.enqueue(messages);
      return;
    }
    enqueueMessages(messages);
  }

  function acceptMessages(messages: SourcedLiveMessage[]) {
    const displayMessages = filterMessages(messages);
    if (displayMessages.length === 0) {
      return;
    }

    registerRoomSources(displayMessages);
    recordMessages(displayMessages);
    metrics.receive(displayMessages.length);
    routeToDisplayScheduler(displayMessages);
  }

  function readRenderLoad(): RenderLoad {
    if (messageFlow === "vertical") {
      return {
        visible: verticalItems.length, pending: verticalRuntime.status.backlog, available: null,
        multiplier: verticalRuntime.status.speedMultiplier, waitingMs: verticalRuntime.waitingMs(),
      };
    }
    const now = Date.now();
    const { fontSize, scrollDuration } = configRef.current.appearance;
    const motion = createLiveMotion(window.innerWidth, 12 * fontSize, fontSize, scrollDuration);
    const tracks = trackReadyTimes(flights.current.values(), trackCount, motion, now);
    return {
      visible: liveItemsRef.current.length,
      pending: pendingMessagesRef.current.length + priorityMessagesRef.current.length,
      available: tracks.filter(at => at <= now).length,
    };
  }

  // 以 CSS 动画实际开始、浏览器布局后的尺寸更新预占信息。
  function startDanmakuItem(id: string, width: number, height: number, elapsed?: number) {
    const flight = flights.current.get(id);
    if (!flight) return;
    const item = liveItemsRef.current.find(value => value.id === id);
    if (!item) return;
    if (elapsed !== undefined) {
      const now = Date.now();
      flight.startedAt = now - elapsed * 1000;
      metrics.start(now - flight.queuedAt);
    }
    flight.right = window.innerWidth + 32 + width;
    flight.speed = (flight.right + 32) / item.duration;
    flight.span = Math.max(1, Math.ceil(height / TRACK_HEIGHT));
  }

  function removeDanmakuItem(itemId: string) {
    flights.current.delete(itemId);
    const nextItems = liveItemsRef.current.filter((item) => item.id !== itemId);
    liveItemsRef.current = nextItems;
    setLiveItems(nextItems);
  }

  useLayoutEffect(() => {
    configRef.current = config;
  }, [config]);

  useLayoutEffect(() => {
    const hasNetworkActiveSession = roomSessions.some((session) =>
      isNetworkSessionActive(session.status),
    );
    if (!hadNetworkActiveSessionRef.current && hasNetworkActiveSession) {
      clearLiveMessageState();
      sourceColorIndexBySessionRef.current.clear();
      sourceColorOrderRef.current = createShuffledSourceColorOrder();
    }
    hadNetworkActiveSessionRef.current = hasNetworkActiveSession;
    sessionsRef.current = new Map(
      roomSessions.map((session) => [session.sessionId, session]),
    );
    const sourceColorOrder = sourceColorOrderRef.current;
    if (sourceColorOrder !== null) {
      syncSourceColorAssignments(
        sourceColorIndexBySessionRef.current,
        sourceColorOrder,
        roomSessions,
      );
    }
    const assignedSourceColors = sourceColorIndexBySessionRef.current;
    setSourceColorBySession((previous) =>
      sourceColorMapsEqual(previous, assignedSourceColors)
        ? previous
        : new Map(assignedSourceColors),
    );
    roomSessionsReadyRef.current = roomSessionsReady;
    const sessionIds = new Set(sessionsRef.current.keys());
    for (const sessionId of pausedRulesBySessionRef.current.keys()) {
      if (!sessionIds.has(sessionId)) {
        pausedRulesBySessionRef.current.delete(sessionId);
      }
    }
    if (!roomSessionsReady || bufferedBatchesRef.current.length === 0) {
      return;
    }
    const batches = bufferedBatchesRef.current.splice(0);
    for (const batch of batches) {
      acceptLiveBatch(batch);
    }
  }, [roomSessions, roomSessionsReady]);

  useLayoutEffect(() => {
    if (!onlineBySession) return;
    updateScopedOnline(scopedStatsStateRef.current, roomSessions.flatMap(session => {
      if (!isSourceActive(session.status) || session.roomId == null) return [];
      const entry = onlineBySession.get(session.sessionId);
      const count = entry?.roomId === session.roomId ? entry.online : null;
      return [{ roomId: session.roomId, count, label: session.anchorName ?? undefined }];
    }));
  }, [roomSessions, onlineBySession]);

  const previousMessageFlowRef = useRef(messageFlow);
  useLayoutEffect(() => {
    if (previousMessageFlowRef.current === messageFlow) {
      return;
    }

    previousMessageFlowRef.current = messageFlow;
    clearHorizontalDisplayState();
    verticalRuntime.clear();
  }, [messageFlow]);

  useLayoutEffect(() => {
    const now = Date.now();
    if (videoPaused) {
      videoPauseStartedRef.current ??= now;
      for (const flight of flights.current.values()) {
        if (flight.video) flight.paused = true;
      }
    } else if (videoPauseStartedRef.current !== null) {
      const elapsed = now - videoPauseStartedRef.current;
      for (const message of [...pendingMessagesRef.current, ...priorityMessagesRef.current]) {
        if (message.isVideo) message.queuedAt = Math.min(now, message.queuedAt + elapsed);
      }
      for (const flight of flights.current.values()) {
        if (flight.video) {
          flight.startedAt += elapsed;
          flight.paused = false;
        }
      }
      videoPauseStartedRef.current = null;
    }
  }, [videoPaused]);

  const lastVideoSeekTokenRef = useRef(videoSeekToken);
  useEffect(() => {
    if (lastVideoSeekTokenRef.current === videoSeekToken) {
      return;
    }
    lastVideoSeekTokenRef.current = videoSeekToken;
    clearVideoDisplayForSeek();
  }, [videoSeekToken]);

  useEffect(() => {
    if (
      windowLabel !== "main" ||
      messageFlow !== "horizontal" ||
      (!hasLiveSource && !mockEnabled)
    ) {
      return;
    }

    const interval = window.setInterval(() => {
      const now = Date.now();
      dropExpiredPendingMessages(now);

      const openItemSlots = Math.max(
        0,
        densityLimits.maxItems - liveItemsRef.current.length,
      );
      if (openItemSlots === 0) {
        return;
      }

      const pendingMessages = takePendingMessages(
        Math.min(densityLimits.perFlush, openItemSlots),
      );

      if (pendingMessages.length === 0) {
        return;
      }

      const nextItems: DanmakuItem[] = [];
      const delayedMessages: QueuedLiveMessage[] = [];

      for (const message of pendingMessages) {
        const sequence = sequenceRef.current;
        const videoOffsetMs = message.videoOffsetMs ?? 0;
        const isBackfill = videoOffsetMs > 0;

        const appearance = configRef.current.appearance;
        const { width, span } = measure(message, appearance, configRef.current.messageDisplay.showEmotes);
        const { fontSize, scrollDuration } = appearance;
        const motion = createLiveMotion(window.innerWidth, width, fontSize, scrollDuration,
          message.kind === "super_chat" ? message.superChatPrice ?? 0 : undefined);
        // 回填在过去的时间点进入，同样避开已有直播弹幕，不清空直播轨道。
        const entryAt = now - videoOffsetMs;
        // 同屏时为直播留一条轨道，避免暂停中的视频占满全部轨道。
        const reserve = message.isVideo && hasLiveRoom ? 1 : 0;
        const plan = nextLiveTrack(flights.current.values(), trackCount, motion, entryAt, sequence, span, reserve);
        if (plan.at > entryAt || plan.track < 0) {
          delayedMessages.push(message);
          continue;
        }
        const id = `${message.id}-${sequence}`;
        const { track } = plan;
        flights.current.set(id, {
          track, span, startedAt: entryAt, queuedAt: message.queuedAt, video: !!message.isVideo,
          right: motion.startX + width, speed: motion.speed,
        });
        sequenceRef.current += 1;

        nextItems.push({
          id,
          kind: message.kind,
          isVideo: message.isVideo,
          sourceLabel: message.sourceLabel,
          sourceColorIndex: message.sourceColorIndex,
          user: message.user,
          text: message.text,
          textColor: message.textColor,
          segments: message.segments,
          currentRoomFanMedalLevel: message.currentRoomFanMedalLevel,
          track,
          duration: motion.duration,
          delay: isBackfill ? -videoOffsetMs / 1000 : 0,
          videoOffsetMs: isBackfill ? videoOffsetMs : undefined,
          createdAt: now,
          followedUser: message.followedUser,
          highlighted: message.highlighted,
          highlight: message.highlight,
          giftIcon: message.giftIcon,
          guardLevel: message.guardLevel,
          isSelf: message.isSelf,
          superChatPrice: message.superChatPrice,
          superChatDuration: message.superChatDuration,
          superChatColor: message.superChatColor,
        });
      }

      if (delayedMessages.length > 0) {
        requeueDelayedMessages(delayedMessages);
      }

      if (nextItems.length === 0) {
        return;
      }

      const nextLiveItems = liveItemsRef.current.concat(nextItems);
      liveItemsRef.current = nextLiveItems;
      setLiveItems(nextLiveItems);
    }, DANMAKU_FLUSH_INTERVAL_MS);

    return () => window.clearInterval(interval);
  }, [
    config.appearance.fontSize,
    config.appearance.scrollDuration,
    config.appearance.showUsername,
    config.messageDisplay.showEmotes,
    densityLimits,
    measure,
    metrics,
    trackCount,
    windowLabel,
    messageFlow,
    hasLiveSource,
    hasLiveRoom,
    mockEnabled,
    videoPaused,
  ]);

  useEffect(() => {
    if (windowLabel !== "main" || !showStats) {
      return;
    }
    refreshStatsSnapshot();
    const timer = window.setInterval(refreshStatsSnapshot, STATS_REFRESH_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [showStats, windowLabel]);

  return {
    ...simulation,
    mockEnabled,
    clearLiveMessageState,
    enqueueLiveBatch,
    historyFeed: history.subscribe,
    // 保留旧调用方的短快照；历史和统计抽屉通过订阅仅读取当前可见窗口。
    get historySnapshot() {
      return showHistory ? history.read({ query: "", roomId: "all", anchor: null }, 300).messages : [];
    },
    metrics,
    readRenderLoad,
    startDanmakuItem,
    items,
    messageFlow,
    pruneVerticalItems: verticalRuntime.prune,
    removeDanmakuItem,
    roomSources,
    setShowStats,
    setShowHistory,
    showHistory,
    showStats,
    sourceColorBySession,
    statsSnapshot: statsSnapshots.all,
    statsSnapshots,
    verticalFlowStatus: verticalRuntime.status,
    verticalItems,
  };
}
