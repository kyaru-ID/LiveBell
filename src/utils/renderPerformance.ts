export type RenderLoad = {
  visible: number;
  pending: number;
  available: number | null;
  waitingMs?: number;
  multiplier?: number;
};

function emptyBucket() {
  return { received: 0, started: 0, dropped: 0, delay: 0, delays: [] as number[] };
}

export type PipelineCounts = {
  received: number;
  byType: number;
  byWord: number;
  byRule: number;
  accepted: number;
};

export class RenderPerformance {
  readonly pipeline: PipelineCounts = { received: 0, byType: 0, byWord: 0, byRule: 0, accepted: 0 };
  private current = emptyBucket();
  private history: (ReturnType<typeof emptyBucket> & { at: number })[] = [];
  private previous = 0;
  private pairs = new Set<string>();
  private conflicts = 0;
  private droppedTotal = 0;
  active = false;

  reset(now: number) {
    this.previous = now;
    this.history = [];
    this.current = emptyBucket();
    this.pairs.clear();
    this.conflicts = 0;
    this.droppedTotal = 0;
  }

  receive(count: number) {
    if (this.active) this.current.received += count;
  }

  drop(count: number) {
    if (!this.active) return;
    this.current.dropped += count;
    this.droppedTotal += count;
  }

  start(delay: number) {
    if (!this.active) return;
    this.current.started++;
    this.current.delay += Math.max(0, delay);
    if (this.current.delays.length < 1024) this.current.delays.push(Math.max(0, delay));
  }

  inspect(stage: HTMLElement) {
    const bounds = stage.getBoundingClientRect();
    const boxes = Array.from(stage.querySelectorAll<HTMLElement>(".danmaku"), element => ({
      id: element.dataset.renderId, rect: element.getBoundingClientRect(),
    })).filter(({ rect }) => rect.right > bounds.left && rect.left < bounds.right &&
      rect.bottom > bounds.top && rect.top < bounds.bottom).sort((first, second) => first.rect.top - second.rect.top);
    const pairs = new Set<string>();
    for (const [index, first] of boxes.entries()) {
      for (let next = index + 1; next < boxes.length; next++) {
        const second = boxes[next];
        if (second.rect.top >= first.rect.bottom) break;
        if (second.rect.left >= first.rect.right || second.rect.right <= first.rect.left) continue;
        const key = JSON.stringify([first.id, second.id].sort());
        if (!this.pairs.has(key)) this.conflicts++;
        pairs.add(key);
      }
    }
    this.pairs = pairs;
    return boxes.length;
  }

  sample(now: number, frames: number) {
    const seconds = Math.max(1, now - this.previous) / 1000;
    const bucket = this.current;
    this.previous = now;
    this.history = this.history.filter(entry => entry.at > now - 10_000);
    this.history.push({ ...bucket, at: now });
    this.current = emptyBucket();
    const totals = this.history.reduce((total, entry) => {
      total.started += entry.started;
      total.dropped += entry.dropped;
      total.delay += entry.delay;
      total.delays.push(...entry.delays);
      return total;
    }, emptyBucket());
    totals.delays.sort((a, b) => a - b);
    const resolved = totals.started + totals.dropped;
    return {
      fps: frames / seconds, received: Math.round(bucket.received / seconds),
      started: Math.round(bucket.started / seconds), conflicts: this.conflicts,
      droppedTotal: this.droppedTotal,
      p95: totals.delays[Math.ceil(totals.delays.length * 0.95) - 1] ?? null,
      delay: totals.started ? totals.delay / totals.started : null,
      dropped: resolved ? 100 * totals.dropped / resolved : null,
    };
  }
}
