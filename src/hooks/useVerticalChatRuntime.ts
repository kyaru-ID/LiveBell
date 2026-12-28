import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type {
  AppearanceConfig,
  VerticalOverflowPolicy,
} from "../types/config";
import type {
  QueuedLiveMessage,
  VerticalChatItem,
} from "../types/danmaku";
import type {
  VerticalFlowStatus,
  VerticalSpeedMultiplier,
} from "../types/verticalFlow";
import {
  enqueueVerticalMessages,
  takeVerticalMessages,
  VERTICAL_FLUSH_INTERVAL_MS,
  verticalFlushLimit,
  verticalSpeedMultiplier,
} from "../utils/verticalChatRuntime";

import type { RenderPerformance } from "../utils/renderPerformance";

type UseVerticalChatRuntimeParams = {
  metrics?: RenderPerformance;
  videoPaused?: boolean;
  active: boolean;
  density: AppearanceConfig["density"];
  policy: VerticalOverflowPolicy;
};

type UseVerticalChatRuntimeResult = {
  items: VerticalChatItem[];
  status: VerticalFlowStatus;
  enqueue: (messages: QueuedLiveMessage[]) => void;
  clear: () => void;
  prune: (itemIds: string[]) => void;
  waitingMs: () => number;
};

function toVerticalChatItem(
  message: QueuedLiveMessage,
  sequence: number,
  createdAt: number,
): VerticalChatItem {
  return {
    id: `${message.id}-vertical-${sequence}`,
    kind: message.kind,
    isVideo: message.isVideo,
    sourceLabel: message.sourceLabel,
    sourceColorIndex: message.sourceColorIndex,
    user: message.user,
    text: message.text,
    textColor: message.textColor,
    segments: message.segments,
    currentRoomFanMedalLevel: message.currentRoomFanMedalLevel,
    createdAt,
    followedUser: message.followedUser,
    highlighted: message.highlighted,
    highlight: message.highlight,
    giftIcon: message.giftIcon,
    guardLevel: message.guardLevel,
    isSelf: message.isSelf,
    superChatPrice: message.superChatPrice,
    superChatDuration: message.superChatDuration,
    superChatColor: message.superChatColor,
  };
}

function currentSpeedMultiplier(
  policy: VerticalOverflowPolicy,
  queue: QueuedLiveMessage[],
  now: number,
  videoPaused: boolean,
): VerticalSpeedMultiplier {
  return policy === "complete" ? verticalSpeedMultiplier(queue, now, videoPaused) : 1;
}

function sameVerticalFlowStatus(
  previous: VerticalFlowStatus,
  next: VerticalFlowStatus,
) {
  return (
    previous.active === next.active &&
    previous.policy === next.policy &&
    previous.backlog === next.backlog &&
    previous.speedMultiplier === next.speedMultiplier &&
    previous.droppedTotal === next.droppedTotal
  );
}

export function useVerticalChatRuntime({
  metrics,
  videoPaused = false,
  active,
  density,
  policy,
}: UseVerticalChatRuntimeParams): UseVerticalChatRuntimeResult {
  const activeRef = useRef(active);
  const policyRef = useRef(policy);
  const previousPolicyRef = useRef(policy);
  const pauseStarted = useRef<number | null>(null);
  const pendingRef = useRef<QueuedLiveMessage[]>([]);
  const visibleRef = useRef<VerticalChatItem[]>([]);
  const sequenceRef = useRef(0);
  const droppedRef = useRef(0);
  const multiplierRef = useRef<VerticalSpeedMultiplier>(1);
  const [items, setItems] = useState<VerticalChatItem[]>([]);
  const [status, setStatus] = useState<VerticalFlowStatus>({
    active,
    policy,
    backlog: 0,
    speedMultiplier: 1,
    droppedTotal: 0,
  });

  const refreshStatus = useCallback(() => {
    const nextStatus: VerticalFlowStatus = {
      active: activeRef.current,
      policy: policyRef.current,
      backlog: pendingRef.current.length,
      speedMultiplier: multiplierRef.current,
      droppedTotal: droppedRef.current,
    };
    setStatus((previousStatus) =>
      sameVerticalFlowStatus(previousStatus, nextStatus)
        ? previousStatus
        : nextStatus,
    );
  }, []);

  const enqueue = useCallback(
    (messages: QueuedLiveMessage[]) => {
      const dropped = enqueueVerticalMessages(
        pendingRef.current,
        messages,
        policyRef.current,
      );
      droppedRef.current += dropped;
      metrics?.drop(dropped);
      multiplierRef.current = currentSpeedMultiplier(
        policyRef.current,
        pendingRef.current,
        Date.now(),
        pauseStarted.current !== null,
      );
      refreshStatus();
    },
    [metrics, refreshStatus],
  );

  const clear = useCallback(() => {
    pendingRef.current = [];
    visibleRef.current = [];
    sequenceRef.current = 0;
    droppedRef.current = 0;
    multiplierRef.current = 1;
    setItems([]);
    refreshStatus();
  }, [refreshStatus]);

  const prune = useCallback(
    (itemIds: string[]) => {
      if (itemIds.length === 0) {
        return;
      }

      const prunedIds = new Set(itemIds);
      const nextItems = visibleRef.current.filter(
        (item) => !prunedIds.has(item.id),
      );
      if (nextItems.length === visibleRef.current.length) {
        return;
      }

      visibleRef.current = nextItems;
      setItems(nextItems);
      refreshStatus();
    },
    [refreshStatus],
  );

  useLayoutEffect(() => {
    activeRef.current = active;
    policyRef.current = policy;
    const now = Date.now();
    if (videoPaused) {
      pauseStarted.current ??= now;
    } else if (pauseStarted.current !== null) {
      const elapsed = now - pauseStarted.current;
      for (const message of pendingRef.current) {
        if (message.isVideo) message.queuedAt = Math.min(now, message.queuedAt + elapsed);
      }
      pauseStarted.current = null;
    }
    if (
      previousPolicyRef.current !== policy &&
      policy === "realtime"
    ) {
      const dropped = enqueueVerticalMessages(
        pendingRef.current,
        [],
        policy,
      );
      droppedRef.current += dropped;
      metrics?.drop(dropped);
    }
    previousPolicyRef.current = policy;
    multiplierRef.current = currentSpeedMultiplier(
      policy,
      pendingRef.current,
      now,
      videoPaused,
    );
    refreshStatus();
  }, [active, policy, metrics, videoPaused, refreshStatus]);

  useEffect(() => {
    if (!active) {
      return;
    }

    const timer = window.setInterval(() => {
      const now = Date.now();
      const limit = verticalFlushLimit(
        density,
        policy,
        pendingRef.current,
        now,
        videoPaused,
      );
      const messages = takeVerticalMessages(pendingRef.current, limit, videoPaused);
      multiplierRef.current = currentSpeedMultiplier(
        policy,
        pendingRef.current,
        now,
        videoPaused,
      );

      if (messages.length > 0) {
        const nextItems = messages.map((message) => {
          metrics?.start(now - message.queuedAt);
          const item = toVerticalChatItem(message, sequenceRef.current, now);
          sequenceRef.current += 1;
          return item;
        });
        visibleRef.current = visibleRef.current.concat(nextItems);
        setItems(visibleRef.current);
      }

      refreshStatus();
    }, VERTICAL_FLUSH_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [active, density, policy, metrics, videoPaused, refreshStatus]);

  function waitingMs() {
    const first = pendingRef.current.find(message => !videoPaused || !message.isVideo);
    return first ? Math.max(0, Date.now() - first.queuedAt) : 0;
  }

  return { items, status, enqueue, clear, prune, waitingMs };
}
