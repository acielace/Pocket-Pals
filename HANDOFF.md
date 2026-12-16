# HANDOFF.md — Live Session State

## 1. Current Goal

- Performance round PUSHED to GitHub: commit `73fd5e1` on `main` (3 fixes: warm-up lag, dead pinch-to-zoom, delayed box tracking; verified statically: tsc, lint, Metro bundle, offline model test, math self-tests). Awaiting on-device (Expo Go) confirmation.

## 2. Working State

- Published to GitHub: `acielace/Pocket-Pals`, branch `main`, head `73fd5e1` = this performance round (petDetector.ts, PetSpotterLive.tsx, _layout.tsx comment, scripts/offline-model-test.cjs, scripts/zoom-tracking-math-test.cjs new, HANDOFF/AGENTS). Push helper (sandbox-side, not in repo): `scripts/push-to-github.sh` — worktree at remote head, root-layout paths, one-shot credential helper, never force-push.
- REPO LAYOUT GOTCHA: remote main has the APP AT THE REPO ROOT; sandbox nests it under `pocket-pals-app/`. Push procedure: `git fetch <url> main`, `git worktree add --detach /tmp/pp-push FETCH_HEAD`, copy corrected `pocket-pals-app/*` files to root-layout paths, commit, `git push <url> HEAD:main`, remove worktree. Never force-push. PAT inline in push URL only.
- `src/lib/petDetector.ts` (EDITED — warm-up fix):
  - `whenThreadIsIdle()` gates the start (RN `requestIdleCallback` + 2.25s safety timeout): warm-up begins only once the JS thread is idle after launch. NOTE: `InteractionManager` was REMOVED from react-native core in RN 0.88 (throws in DEV) — tsc caught this; never use it.
  - `yieldToUI()` (rAF → setImmediate) inserted between EVERY heavy phase: platform import → tf import → jpeg/coco-ssd import → tf.ready() → loadGraphModel → warm-up inference. Tab switching/rendering stays responsive throughout.
  - Weight shards read via NEW `expo-file-system` `File.bytes()` (native Uint8Array; the old `base64ToBytes` loop over ~7.3MB of base64 measured ~157ms in Node V8, 2-4x worse in Hermes). `bytesResponse()` guards view-vs-buffer length. Legacy `expo-file-system/legacy` import kept for copy/download/mkdir.
  - Runtime imports trimmed to `@tensorflow/tfjs-core` + `@tensorflow/tfjs-converter` (verified in the Metro bundle: `tfjs-layers`/`tfjs-data`/`register_all_gradients` = 0 hits; core/converter/cpu/react-native present). Type-only import from core. Platform-import failure now explicitly imports `@tensorflow/tfjs-backend-cpu`.
  - Singleton unchanged → exactly one warm-up, reused by every camera open; no background camera; fully offline.
- `src/app/_layout.tsx` (EDITED — comment only): warm-up comment now states the load waits for thread idle + yields (behavior unchanged: `warmPetDetector()` call).
- `src/components/PetSpotterLive.tsx` (EDITED — pinch + tracking):
  - ZOOM: `GestureDetector` + `Gesture.Pinch()` (RNGH v3.3.0, already an expo dependency; expo-router's StackView provides the GestureHandlerRootView). Worklet `.onStart` snapshots `pinchBaseSV = zoomSV` + sets `pinchActiveSV`; worklet `.onUpdate` writes `zoomSV = clamp(pinchBase + (scale - 1) * 0.5, 0, 1)`; `useAnimatedReaction` (≥0.005) → `runOnJS(applyZoom)` → `setZoom` → CameraView `zoom` prop → native `setZoomRatio`. TWO root causes fixed: (1) raw JS responder multi-touch is unreliable (facebook/react-native#22680; Android ignores multi-touch moves, iOS responder stealable) — replaced by the native recognizer running on the UI thread; (2) the old multiplicative map `base * scale` could NEVER leave 0 from an un-zoomed session (base=0) — replaced by an additive-in-spread map (gain 0.5). "Zoom N%" chip kept. Tap-to-focus unchanged (responder layer), suppressed after pinches via `pinchActiveSV` or `dragRef.two`; new `onResponderTerminate` cleanup; `react-hooks/refs` lint kept clean by using shared values, not refs, for pinch state.
  - TRACKING: `lockOn`/`placeAtCenter`/`driftHome` now write TARGET shared values; `useFrameCallback` worklet eases `boxX/Y/W/H` toward targets every animation frame — exponential approach `1 - exp(-dt·k)` (k=13 pos / 11 size, dt clamped 50ms), early-out when converged (<0.5px). Result: the box glides continuously between detection cycles instead of jumping once per second, no overshoot, jitter filtered, smooth return to center (1400ms hold kept). Old per-detection withSpring removed; breathing gap 90ms → 60ms. Everything else (blur-gated unmount, permission flow, chip texts, add.tsx wiring) untouched.
- Verification done (all green):
  - `npx tsc --noEmit` exit 0; `npx expo lint` exit 0 (after replacing the flagged ref-touching gesture callbacks with shared values).
  - Metro entry bundle HTTP 200 (15.2MB, `?transform.routerRoot=src/app`); grep: new identifiers present (`PinchGesture` 44, `warmPetDetector` 3, chip strings), ALL removed identifiers absent (`pinchRef`, `exposure`, tfjs-layers/data, register_all_gradients), the 2 `InteractionManager` bundle hits are RN's own removal-invariant + our comments only.
  - `node scripts/offline-model-test.cjs` (UPDATED to mirror the new phone path: core+converter+backend-cpu, direct native-byte shard reads, base64ToBytes correctness check for JPEG frames): PASS — model.json parses (262 tensors), 5/5 shards bundled, offline loadGraphModel OK, warm-up OK, full detect() pipeline OK.
  - `node scripts/zoom-tracking-math-test.cjs` (NEW): PASS — monotonic pinch in/out, reaches bounds, un-zoomed session leaves 0 (the old bug), wild scales clamped, consecutive pinches continue from current zoom, sparse prop updates; smoothing: 0.48s step converge, no overshoot, continuous glide between detections, jitter filtered, smooth return to center.
- NOT verifiable in sandbox (needs Expo Go on device): actual pinch feel/gain (0.5 = doubling finger spread ≈ half hardware range — tune if too fast/slow), tracking smoothness in practice, warm-up UX during real model load.
- Planned (not implemented): GPS/time capture (Step 4), collection gallery (Step 5), entry edit/delete (Step 6), account system.

## 3. Blockers / Traps

- None blocking. Platform facts verified in package sources: expo-camera 58.0.14 applies the `zoom` prop natively on both platforms (Android `Prop("zoom")` → `setCameraZoom` → `cameraControl.setZoomRatio` clamped to [1, maxZoomRatio], re-applied on camera recreation; iOS `view.zoom` → `sessionManager.updateZoom()`); no gesture recognizers inside expo-camera; no imperative setZoom (zoom flows through the prop).
- Trap: two mounted CameraViews conflict on Android — keep the blur-gated unmount; Collection tab never mounts a camera.
- Trap: curl-ing Metro needs the expo-router entry path AND `?transform.routerRoot=src/app`.
- Trap: `InteractionManager` throws in RN 0.88 DEV — use `requestIdleCallback` (globals registered in `Libraries/Core/setUpTimers.js`).
- Trap: RNGH gesture callbacks that touch refs trip `react-hooks/refs` — keep gesture state in shared values.
- Exposure is out of scope by user decision — do not repair, replace, or redesign it.
- User's local VS Code may show TS2307 for tfjs imports until `npm install` + "TypeScript: Restart TS Server".

## 4. Immediate Next Step

- Device test in Expo Go (`npm install`, `npx expo start`): app stays responsive while the spotter warms up (switch tabs freely, no freezes); camera opens with the box gliding to pets continuously (no multi-second lag, no jumps); two-finger pinch zooms the real camera preview smoothly in/out from the very first pinch with the "Zoom N%" chip, no slider, and never drops a focus ring; tap-to-focus, shutter, confirm flow unchanged. If the pinch feels too fast/slow, tune the 0.5 gain in `.onUpdate` (PetSpotterLive) — single constant.
- After device confirmation: proceed to Step 4 (timestamp + GPS in `src/app/add.tsx`). This round is already pushed (`73fd5e1`); future pushes use `scripts/push-to-github.sh`.
