// Run from the mobile folder:  npx tsx --test src/exercises/crunch.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { CrunchCounter, hipAngleOf } from "./crunch.ts";

function rng(seed) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

// One crunch: rest -> down by `depth` -> back to rest, smooth, over `len` frames (25 fps).
const crunch = (rest, depth, len = 50) =>
  Array.from({ length: len }, (_, i) => rest - (depth / 2) * (1 - Math.cos((2 * Math.PI * i) / len)));
const hold = (v, n) => Array(n).fill(v);

function run(signal, opts) {
  const c = new CrunchCounter(opts);
  for (const a of signal) c.update(a);
  return c;
}

test("10 crunches (25 degree curl) count as 10", () => {
  const sig = [...hold(125, 20)];
  for (let i = 0; i < 10; i++) sig.push(...crunch(125, 25), ...hold(125, 10));
  assert.equal(run(sig).reps, 10);
});

test("works for any starting angle (110 or 140) without changing numbers", () => {
  for (const rest of [105, 125, 140]) {
    const sig = [...hold(rest, 20)];
    for (let i = 0; i < 6; i++) sig.push(...crunch(rest, 25), ...hold(rest, 10));
    assert.equal(run(sig).reps, 6, `rest ${rest}`);
  }
});

test("full sit-ups (60 degree curl) also count", () => {
  const sig = [...hold(125, 20)];
  for (let i = 0; i < 5; i++) sig.push(...crunch(125, 60, 70), ...hold(125, 10));
  assert.equal(run(sig).reps, 5);
});

test("tiny movements (8 degrees) are not crunches", () => {
  const sig = [...hold(125, 20)];
  for (let i = 0; i < 8; i++) sig.push(...crunch(125, 8), ...hold(125, 10));
  assert.equal(run(sig).reps, 0);
});

test("small crunches (14 degrees) are counted", () => {
  const sig = [...hold(125, 20)];
  for (let i = 0; i < 10; i++) sig.push(...crunch(125, 14), ...hold(125, 10));
  assert.equal(run(sig).reps, 10);
});

test("tracking jitter (+/-3) and dropped frames do not change the count", () => {
  const r = rng(11);
  const sig = [...hold(125, 20)];
  for (let i = 0; i < 10; i++) sig.push(...crunch(125, 28), ...hold(125, 10));
  const noisy = sig.map((a) => (r() < 0.05 ? null : a + (r() - 0.5) * 6));
  assert.equal(run(noisy).reps, 10);
});

test("slowly shifting position (25 degrees over 40 s) is not a crunch", () => {
  const n = 1000;
  const sig = Array.from({ length: n }, (_, i) => 135 - (25 * i) / n);
  assert.equal(run(sig).reps, 0);
});

test("lying still is 0, and curling up without coming back is 0", () => {
  assert.equal(run(hold(125, 300)).reps, 0);
  assert.equal(run([...hold(125, 20), ...crunch(125, 25).slice(0, 25), ...hold(100, 40)]).reps, 0);
});

test("if stuck curled for too long it starts fresh and keeps counting", () => {
  const sig = [...hold(125, 20), ...hold(95, 200)]; // changed position, never came back
  for (let i = 0; i < 4; i++) sig.push(...crunch(95, 25), ...hold(95, 10));
  assert.equal(run(sig).reps, 4);
});

test("hipAngleOf: knees up, shoulders curled gives a smaller angle; picks the visible side", () => {
  const lm = (sh, hip, kn, visL = 1, visR = 1) => {
    const a = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 1 }));
    a[11] = { ...sh, visibility: visL }; a[23] = { ...hip, visibility: visL }; a[25] = { ...kn, visibility: visL };
    a[12] = { x: 9, y: 9, z: 0, visibility: visR }; a[24] = { x: 9.1, y: 9.4, z: 0, visibility: visR }; a[26] = { x: 9.2, y: 9.1, z: 0, visibility: visR };
    return a;
  };
  const flat = lm({ x: -1, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0.7, y: -0.7, z: 0 }, 1, 0.1); // 135 degrees
  assert.ok(Math.abs(hipAngleOf(flat) - 135) < 1e-6);
  assert.equal(hipAngleOf([]), null);
});
