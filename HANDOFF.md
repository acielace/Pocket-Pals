# HANDOFF.md — Live Session State

## 1. Current Goal

- Speed round PUSHED to GitHub (see §2 head): device logs analyzed (backend=rn-webgl, model ready at +3635ms, first-detection compile 2685ms); the redundant zero-tensor warm-up pass was deleted — the first REAL detection is now the warm-up, so the pet box lands ~0.5s earlier and every open of the camera pays no duplicate inference. Awaiting on-device retest with per-detect timings.

## 2. Working State

- Published to GitHub: `acielace/Pocket-Pals`, branch `main`, head = "Spot faster: drop the zero-tensor warm-up; per-detect timing logs" (on top of device round 1 `ecdd3ff` and performance round `73fd5e1`). Push helper (sandbox-side, not in repo): `scripts/push-to-github.sh` — worktree at remote head, root-layout paths, one-shot credential helper, never force-push; honors `MSG=` env for the commit message. A GitHub PAT must be pasted per session (never stored anywhere — user asked twice, refused: public repo + permanent git history + never-store-credentials).
- DEVICE LOG ANALYSIS (user's Expo Go run after `ecdd3ff`):
  - `[spotter] tf.ready backend=rn-webgl at +2952ms` — GPU backend works; model fully loaded at +3635ms. Startup stutter: user did NOT report it this round — the de-blocking (lazy model.json eval, no inference at startup) appears to have worked.
  - `[spotter] warm-up inference +2685ms` — the zero-tensor pre-pass cost a full 2.7s BEFORE the first real detection could run. This was the main reason the box took ~4-5s to lock onto a pet. FIX: deleted the pre-pass; the first real detection compiles the same GPU shaders itself, so the box now lands ~0.5s earlier and nothing else changes.
  - 13× `tf.nonMaxSuppression() in webgl locks the UI thread` — verified in coco-ssd 2.2.3 source: its OWN NMS already switches to the cpu backend before running (`if (tf.getBackend() === 'webgl') tf.setBackend('cpu')`). The warning therefore comes from the NMS op BAKED INTO the exported SSD graph, executed synchronously on webgl once per detect. NOT fixable at app level; removing it requires re-exporting the model without baked-in post-processing (possible future item, needs tfjs converter work). It is DEV-log noise plus a per-cycle JS lock that is part of detect time.
- `src/lib/petDetector.ts` (EDITED): removed `primed` flag + zero-tensor warm-up block from `detect()`; added module-level `detectCount` and DEV per-detect timings (`[spotter] detect#N in Xms` for N ≤ 3 and every 25th) to measure steady-state detect cost on device — this number decides whether a coco-ssd fork with async readbacks (its `dataSync()` calls on webgl lock the JS thread per detect) is worth doing next round. Header comment updated (no separate warm-up pass).
- `src/components/PetSpotterLive.tsx` (EDITED): comment-only (warm-up wording). `src/app/_layout.tsx`: comment-only. No behavior changes beyond the warm-up deletion.
- Verification done (all green): `npx tsc --noEmit` exit 0; `npx expo lint` exit 0; `node scripts/offline-model-test.cjs` PASS (warm-up executeAsync 2947ms + full detect pipeline on CPU/Node); `node scripts/zoom-tracking-math-test.cjs` PASS.
- Expectation to communicate: after opening the camera, the box now takes ~2.5-3.5s to lock onto the first pet (one-time GPU shader compilation, unavoidable in Expo Go — any JS task blocks the whole JS thread; only the camera's native preview hides it). Every pet after that should be spotted in well under a second. The detect# logs will confirm the steady-state number.
- Planned (not implemented): GPS/time capture (Step 4), collection gallery (Step 5), entry edit/delete (Step 6), account system; optional future: model re-export without baked-in NMS + coco-ssd fork with async readbacks if detect# timings show a slow steady state.

## 3. Blockers / Traps

- None blocking. Traps carried over: two mounted CameraViews conflict on Android — keep the blur-gated unmount; Collection tab never mounts a camera. curl-ing Metro needs the expo-router entry path AND `?transform.routerRoot=src/app`. `InteractionManager` throws in RN 0.88 DEV — use `requestIdleCallback`. RNGH gesture callbacks touching refs trip `react-hooks/refs` — keep gesture state in shared values. The root layout's explicit `GestureHandlerRootView` is REQUIRED for pinch (expo-router does not provide one). Exposure is out of scope by user decision. Sandbox top-level scripts/ map to repo-root scripts/ when pushing.
- GitHub token handling: the PAT must be supplied fresh each session; never saved to any file.

## 4. Immediate Next Step

- Device retest (`git pull`, `npx expo start --clear`): confirm (1) pinch zoom works (no GestureDetector error); (2) launch stays smooth; (3) first pet box lands ~0.5s earlier than last round; (4) send the new `[spotter] detect#1/2/3/25 ...` timings — if steady-state detects are ≥1s, the next lever is a coco-ssd fork with async GPU readbacks and/or a model re-export without baked-in NMS.
- After device confirmation: proceed to Step 4 (timestamp + GPS in `src/app/add.tsx`).
