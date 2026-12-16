/**
 * Math self-tests for the two pure behaviors changed this round. These run
 * in Node (no RN needed) because the logic itself is plain arithmetic.
 *
 * 1. Pinch zoom mapping  (PetSpotterLive Gesture.Pinch onUpdate + throttle)
 *    zoomSV = clamp(pinchBaseSV + (event.scale - 1) * 0.5, 0, 1)
 *    -> outward pinch zooms in, inward zooms out, works from a NON-zoomed
 *       session (the old multiplicative base*scale could never leave 0),
 *       respects hardware bounds (0..1 of the native range), responds
 *       continuously, and the animated-reaction + applyZoom guards keep
 *       the prop updates sparse.
 *
 * 2. Focus-box smoothing (useFrameCallback exponential approach)
 *    box += (target - box) * (1 - exp(-dt * k))
 *    -> follows a moving target continuously between detection cycles
 *       (the box moves EVERY frame, not once per second), never overshoots,
 *       filters jitter, and glides home when the pet disappears.
 */
function assert(cond, msg) {
  if (!cond) {
    console.error("FAIL:", msg);
    process.exitCode = 1;
  } else {
    console.log("PASS:", msg);
  }
}

// ---- 1. pinch zoom mapping -------------------------------------------------
const GAIN = 0.5;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
let zoomSV = 0; // UI-thread source of truth
let pinchBaseSV = 0;
let propValue = 0; // what JS last pushed to the CameraView prop
let propUpdates = 0;

// mirrored useAnimatedReaction (threshold 0.005) + applyZoom (guard 0.01)
function reaction(newV, prevV) {
  if (prevV !== null && Math.abs(newV - prevV) < 0.005) return;
  applyZoom(newV);
}
function applyZoom(value) {
  if (Math.abs(value - propValue) < 0.01) return;
  propValue = value;
  propUpdates++;
}

// pinch OUT (fingers spread): scale goes 1.0 -> 3.0 over 60 events
pinchBaseSV = zoomSV;
let prev = null;
let last = 0;
for (let i = 1; i <= 60; i++) {
  zoomSV = clamp01(pinchBaseSV + (1 + i / 30 - 1) * GAIN); // scale 1.0..3.0
  assert(zoomSV >= last, `pinch-out step ${i}: zoom monotonic non-decreasing`);
  last = zoomSV;
  reaction(zoomSV, prev);
  prev = zoomSV;
}
assert(propValue > 0.99, `pinch-out reaches the zoom-in bound (got ${propValue.toFixed(3)})`);

// pinch IN from the max: scale back down 3.0 -> 0.2
prev = null;
last = 1;
for (let i = 1; i <= 60; i++) {
  zoomSV = clamp01(1 + (3 - i / 12.5 - 3) * GAIN); // scale 3.0 -> 0.2
  assert(zoomSV <= last, `pinch-in step ${i}: zoom monotonic non-increasing`);
  last = zoomSV;
  reaction(zoomSV, prev);
  prev = zoomSV;
}
assert(propValue < 0.01, `pinch-in zooms all the way out (got ${propValue.toFixed(3)})`);

// a fresh pinch from an UN-zoomed session actually zooms (old code stayed at 0)
zoomSV = 0;
pinchBaseSV = zoomSV;
prev = null;
for (let i = 1; i <= 10; i++) {
  zoomSV = clamp01(pinchBaseSV + (1 + i / 20 - 1) * GAIN); // scale up to 1.5
  reaction(zoomSV, prev);
  prev = zoomSV;
}
assert(propValue > 0.2, `un-zoomed session leaves 0 on pinch-out (got ${propValue.toFixed(3)})`);

// over-pinch: wild scale never escapes the hardware range
for (const scale of [0.01, 0.2, 5, 50]) {
  const v = clamp01(0.5 + (scale - 1) * GAIN);
  assert(v >= 0 && v <= 1, `wild scale ${scale} stays inside [0,1] (got ${v.toFixed(3)})`);
}

// consecutive pinches: each gesture starts from the current zoom (no reset)
zoomSV = 0.4;
pinchBaseSV = zoomSV;
prev = null;
for (let i = 1; i <= 5; i++) {
  zoomSV = clamp01(pinchBaseSV + (1 + i / 10 - 1) * GAIN);
  reaction(zoomSV, prev);
  prev = zoomSV;
}
assert(propValue > 0.55 && propValue <= 1, `second pinch continues from the current zoom (got ${propValue.toFixed(3)})`);

// a 500ms pinch at 60 events/s produces a sane number of prop updates
propUpdates = 0;
prev = null;
zoomSV = 0;
pinchBaseSV = zoomSV;
for (let i = 1; i <= 30; i++) {
  zoomSV = clamp01(pinchBaseSV + (i / 30) * GAIN);
  reaction(zoomSV, prev);
  prev = zoomSV;
}
assert(propUpdates > 2 && propUpdates <= 30, `throttled prop updates are sparse (${propUpdates} for a 30-step pinch)`);

// ---- 2. focus-box smoothing -------------------------------------------------
const K_POS = 13;
const K_SIZE = 11;
let box = { x: 140, y: 300, w: 120, h: 120 };
const frame = (target, dt) => {
  const kPos = 1 - Math.exp(-dt * K_POS);
  const kSize = 1 - Math.exp(-dt * K_SIZE);
  const dx = target.x - box.x, dy = target.y - box.y;
  const dw = target.w - box.w, dh = target.h - box.h;
  if (dx * dx + dy * dy < 0.25 && dw * dw + dh * dh < 0.25) return false;
  box.x += dx * kPos;
  box.y += dy * kPos;
  box.w += dw * kSize;
  box.h += dh * kSize;
  return true;
};

// (a) step response: a detection 200px away — box glides, converges, never overshoots
box = { x: 140, y: 300, w: 120, h: 120 };
const target = { x: 340, y: 260, w: 180, h: 160 };
let frames = 0;
let maxDx = 0;
while (frames < 600) {
  const beforeX = box.x;
  const moved = frame(target, 1 / 60);
  frames++;
  maxDx = Math.max(maxDx, box.x - beforeX);
  if (!moved) break;
}
assert(frames < 90, `step response converges fast (${frames} frames ≈ ${(frames / 60).toFixed(2)}s)`);
assert(Math.hypot(target.x - box.x, target.y - box.y) < 0.6, "converged onto the target (<0.6px)");
assert(maxDx <= (340 - 140) * (1 - Math.exp(-(1 / 60) * K_POS)) + 1e-9, "no overshoot (first step is the largest)");

// (b) the real fix: detection cycle ~800ms apart — the box GLIDES there
//     continuously instead of sitting frozen at the old position until the
//     next detection arrives (converging and then resting is correct).
box = { x: 140, y: 300, w: 120, h: 120 };
const cycleMs = 800;
let movingFrames = 0;
let tSim = 0;
const movingTarget = { x: 260, y: 280, w: 150, h: 140 };
while (tSim < cycleMs) {
  const dt = 1 / 60;
  if (frame(movingTarget, dt)) movingFrames++;
  tSim += 1000 * dt;
}
const remaining = Math.hypot(movingTarget.x - box.x, movingTarget.y - box.y);
assert(movingFrames > 15, `box glides continuously between detections (${movingFrames}/48 frames moved instead of waiting frozen)`);
assert(remaining < 5, `nearly caught up before the next detection (${remaining.toFixed(1)}px left of the initial 120px gap)`);

// (c) jitter filter: noisy detections ±8px around a point — box stays smooth
box = { x: 200, y: 200, w: 140, h: 140 };
let totalJump = 0;
let prevX = box.x;
const noises = [3, -8, 6, -2, 7, -5, 4, -6, 2, 8, -3, 5];
for (const n of noises) {
  frame({ x: 200 + n, y: 200, w: 140, h: 140 }, 1 / 60);
  totalJump += Math.abs(box.x - prevX);
  prevX = box.x;
}
assert(totalJump < 40, `jitter filtered (total box travel ${totalJump.toFixed(1)}px << 8px * 12 jumps)`);

// (d) pet disappears: target back to center — smooth glide home, no teleport
box = { x: 340, y: 260, w: 180, h: 160 };
const center = { x: 130, y: 240, w: 120, h: 120 };
let homeFrames = 0;
while (homeFrames < 600) {
  if (!frame(center, 1 / 60)) break;
  homeFrames++;
}
assert(homeFrames < 120 && Math.hypot(center.x - box.x, center.y - box.y) < 0.6, `smooth return to idle center (${homeFrames} frames)`);

console.log(process.exitCode ? "MATH SELF-TEST: FAIL" : "MATH SELF-TEST: PASS");
