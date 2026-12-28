import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createLiveMotion,
  isProtectedMessage,
  resolveSuperChatDurationMultiplier,
} from "../src/utils/danmakuRuntime.ts";

function assertDuration(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-9);
}

test("protects self danmaku without protecting other danmaku", () => {
  assert.equal(
    isProtectedMessage({ kind: "danmaku", isSelf: true }),
    true,
  );
  assert.equal(isProtectedMessage({ kind: "danmaku" }), false);
  assert.equal(
    isProtectedMessage({ kind: "danmaku", isSelf: false }),
    false,
  );
});

test("protects followed danmaku without protecting generic highlights", () => {
  assert.equal(
    isProtectedMessage({ kind: "danmaku", followedUser: true }),
    true,
  );
  assert.equal(
    isProtectedMessage({ kind: "danmaku", followedUser: false }),
    false,
  );
  assert.equal(
    isProtectedMessage({ kind: "danmaku", highlighted: true }),
    false,
  );
  assert.equal(isProtectedMessage({ kind: "danmaku" }), false);
});

test("keeps special message kinds protected", () => {
  for (const kind of ["super_chat", "guard", "gift"] as const) {
    assert.equal(isProtectedMessage({ kind }), true);
  }
});

test("maps super chat price boundaries to duration multipliers", () => {
  const cases: Array<[number | undefined, number]> = [
    [undefined, 1.2],
    [0, 1.2],
    [-1, 1.2],
    [Number.NaN, 1.2],
    [Number.POSITIVE_INFINITY, 1.2],
    [1, 1.2],
    [29, 1.2],
    [30, 1.3],
    [49, 1.3],
    [50, 1.4],
    [99, 1.4],
    [100, 1.55],
    [499, 1.55],
    [500, 1.75],
    [999, 1.75],
    [1000, 2],
    [1999, 2],
    [2000, 2.25],
  ];

  for (const [price, expected] of cases) {
    assert.equal(resolveSuperChatDurationMultiplier(price), expected);
  }
});

test("keeps equal speed across ordinary message widths and adjusts time to clear each tail", () => {
  const short = createLiveMotion(1080, 80, 20, 12);
  const normal = createLiveMotion(1080, 240, 20, 12);
  const long = createLiveMotion(1080, 600, 20, 12);
  assertDuration(normal.duration, 12);
  assert.ok(short.duration < normal.duration && normal.duration < long.duration);
  for (const motion of [short, normal, long]) {
    assertDuration(motion.speed, normal.speed);
    assertDuration(motion.duration * motion.speed, motion.distance);
  }
});

test("increases default super chat duration across all price tiers", () => {
  const durations = [1, 30, 50, 100, 500, 1000, 2000].map((price) =>
    createLiveMotion(1080, 240, 20, 12, price).duration,
  );

  durations.forEach((duration, index) => {
    assertDuration(
      duration,
      [14.4, 15.6, 16.8, 18.6, 21, 24, 27][index],
    );
  });
  for (let index = 1; index < durations.length; index += 1) {
    assert.ok(durations[index] > durations[index - 1]);
  }
});

test("caps high-price super chat duration at 45 seconds", () => {
  assert.equal(
    createLiveMotion(1080, 240, 20, 24, 2000).duration,
    45,
  );
});
