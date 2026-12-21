# AGENTS.md — Pocket Pals Project Rulebook

## 1. Project Summary

- Offline-first React Native app (Expo SDK 58, expo-router, TypeScript strict) for collecting real cats and dogs: the capture screen's live camera finds pets, shutter saves photo + timestamp (GPS pending Step 4), SQLite stores the collection; detection is TensorFlow.js COCO-SSD bundled in-app (no internet needed). The camera exists ONLY in the capture screen; the Collection tab shows collected pets only.

## 2. Commands

- Install: `npm install` (deps: node >= 18; .npmrc must stay next to package.json)
- Run (dev server, terminal stays open): `npx expo start`
- Run on device: Expo Go app, same Wi-Fi, scan QR (or `npx expo start --tunnel`)
- Typecheck: `npx tsc --noEmit` (must exit 0)
- Lint: `npx expo lint` (must exit 0)
- Reset Metro cache after dependency/config changes: `npx expo start --clear`
- No test suite exists yet; typecheck + lint + manual Expo Go testing are the verification loop. Never list a command that was not run against this repo.

## 3. Architecture & Boundaries

- Entry: `package.json` main = `expo-router/entry`; file routing over `src/app/` (`_layout.tsx` → `index`, `add`, `stats`).
- `src/app/_layout.tsx`: root Stack + single `BottomNav` above the navigator + `warmPetDetector()` startup pre-warm (loads the detection model only — no camera, no background processes, NO inference) + the app wrapped in an explicit `GestureHandlerRootView` (style flex:1) from react-native-gesture-handler. The GestureHandlerRootView is REQUIRED for the capture screen's pinch gesture — expo-router's Stack does NOT provide one (device-verified; without it GestureDetector throws in DEV and gestures die). Do not move the nav back into screens (per-screen copies broke underline sliding).
- `src/components/PetSpotterLive.tsx`: THE live camera — the app's only camera surface (permission flow asked on entry, detection loop, focus box + percentage badge, tap-to-focus ring, pinch-to-zoom with transient readout chip). Mounted only by `add.tsx`; it unmounts its CameraView on blur, releasing the camera when the screen closes. The Collection tab must never mount it or any CameraView.
- ZOOM (PetSpotterLive): pinch-to-zoom is a NATIVE react-native-gesture-handler gesture — `GestureDetector` + `Gesture.Pinch()` wrapped around the plain responder view (the root layout provides the required `GestureHandlerRootView` explicitly — never rely on expo-router to supply one). Worklet `.onStart` snapshots `pinchBaseSV = zoomSV`, worklet `.onUpdate` writes `zoomSV = clamp(pinchBase + (scale - 1) * 0.5, 0, 1)` (ADDITIVE in the spread — the old multiplicative `base * scale` could never leave 0 on an un-zoomed session), `useAnimatedReaction` pushes changes ≥ 0.005 to JS `applyZoom` → `setZoom` → CameraView `zoom` prop → native `setZoomRatio` (hardware clamps apply). Never go back to a raw-responder multi-touch pinch: RN's JS responder does not reliably deliver multi-touch moves (facebook/react-native#22680). Tap-to-focus stays on the responder layer and is suppressed when `pinchActiveSV` is true or the touch session saw two fingers (`dragRef.two`).
- `src/app/index.tsx`: the Collection tab — header, milestone chip, collection display. NO camera, no PetSpotterLive, no camera buttons (user decision: the tab shows collected pets only).
- `src/app/add.tsx`: capture screen — full-bleed PetSpotterLive plus capture chrome (shutter, shutter-sound toggle (AsyncStorage key `pp-shutter-sound`), confirm sheet, species save). It passes `cameraRef` into PetSpotterLive; do not create a second CameraView.
- `src/lib/petDetector.ts`: app-wide singleton `loadPetDetector()`; model bundled at `assets/models/ssd-mobilenetv2/` (model.json inlined via DYNAMIC import inside the load; shards via `require()` + expo-asset); document-folder cache `spotter-model/`; network fetch is fallback only. Warm-up inference runs on the first detect (camera time), not at load.
- WARM-UP COOPERATIVENESS (petDetector): the load is non-blocking by construction — `whenThreadIsIdle()` (RN `requestIdleCallback`; NOTE: InteractionManager was REMOVED from react-native core in RN 0.88 and throws in DEV — never use it) gates the start, and `yieldToUI()` (rAF → setImmediate) separates every heavy phase (platform import → tf import → model import → tf.ready → loadGraphModel). The inlined `model.json` is DYNAMICALLY imported inside the load (a static import evaluated the multi-megabyte module during launch, before the idle gate could run). The warm-up INFERENCE is NOT part of startup: it primes lazily on the first `detect()` call (inside the camera, invisible behind the live preview) because a second-plus single inference task cannot be split. Runtime imports are `@tensorflow/tfjs-core` + `@tensorflow/tfjs-converter` ONLY (full `@tensorflow/tfjs` additionally parsed layers/data/gradients for nothing; coco-ssd needs just core+converter; keep the type-only import for types). Weight shards are read via the NEW `expo-file-system` `File.bytes()` (native bytes, no base64, no JS decode loop); the legacy `expo-file-system/legacy` import stays for copy/delete/mkdir. If the tfjs-react-native platform import fails, `@tensorflow/tfjs-backend-cpu` is imported explicitly. DEV-only `[spotter] ...` phase timing logs exist for diagnosing device stutter — keep them `__DEV__`-guarded.
- TRACKING (PetSpotterLive): detection results and idle placement write TARGET shared values (`targetX/Y/W/H`); a `useFrameCallback` worklet eases `boxX/Y/W/H` toward them every frame — exponential approach `1 - exp(-dt·k)` (k=13 pos, 11 size, dt clamped 50 ms), early-out when converged. Do not animate the box with per-detection springs/timers again; write targets only.
- Verification scripts: `node scripts/offline-model-test.cjs` (zero-network model init, mirrors the phone path), `node scripts/zoom-tracking-math-test.cjs` (pinch mapping + smoothing math).
- Detection pipeline: PetSpotterLive loop → `takePictureAsync` (silent, quality 0.35) → `manipulateAsync` resize 320 → `detector.detect` (base64) → shared values. Loop pauses on blur (`focused`), `suspended` prop (confirm sheet), and backgrounded AppState.
- Coordinate mapping is "cover" scaling (photo → view) inside `lockOn`; zoom is applied natively before capture so the mapping stays valid at any pinch-zoom level.
- `metro.config.js` extends `expo/metro-config` and adds `bin` to assetExts — required for the bundled shards.
- Never modify: `src/lib/database.ts` (entries schema + 4 seed rows `seed-cat-1/2`, `seed-dog-1/2`), `src/lib/seedPhotos.ts`, `src/theme.ts` palette, `assets/models/**` (offline model), `.npmrc`.
- `src/app/stats.tsx` reads live counts via `useFocusEffect` + `getStats()`.

## 4. Coding Rules

- TypeScript strict, `@/` alias for `src/` only; no new UI libraries.
- Never let a React state update remount `CameraView` or flip container background colors — overlays are Reanimated shared values, not conditional renders (this class of change caused a past white-flash regression).
- Reanimated shared values are mutated via `.value =` in component-body helpers and gesture/frame worklets; `react-hooks/immutability` is disabled file-wide in PetSpotterLive for this reason — do not re-enable it there, and do not extend the disable elsewhere. Gesture callbacks that touch refs trigger `react-hooks/refs`; keep pinch state in shared values (e.g. `pinchActiveSV`), not refs, so no extra eslint disable is needed.
- New `.bin`-style assets: add extension to `metro.config.js` assetExts and to `src/types/asset-bin.d.ts` pattern if needed; load via `expo-asset`.
- expo-camera SDK 58 hard limits (verified in package source): no point-of-interest focus API (tap-to-focus is a visual ring + continuous autofocus), no native pinch gesture INSIDE expo-camera — the app's pinch comes from react-native-gesture-handler v3 (already an expo dependency; `Gesture.Pinch()` is marked deprecated in v3 in favor of `usePinchGesture`, but it routes to the battle-tested legacy detector and is fine on `~3.3.0`), `zoom` prop is 0..1 of hardware range (verified: Android `setCameraZoom` → `cameraControl.setZoomRatio` clamped to [1, maxZoomRatio]; iOS `view.zoom` → `sessionManager.updateZoom()`); there is NO imperative setZoom — zoom must flow through the prop. Exposure control was REMOVED from the project scope by user decision (expo-camera only exposes exposure compensation on web) — do not reintroduce it. Zoom is pinch-only — no slider (user decision).
- Detection photos must stay small (320px, low quality) and silent (`shutterSound: false`); never use `skipProcessing` (orientation uncertainty breaks box mapping).
- Known traps: two mounted CameraViews conflict on Android — keep PetSpotterLive's blur-gated unmount so only one ever exists; deleting `metro.config.js` or `expo-asset` breaks offline detection; do not append to HANDOFF.md (full overwrite only); `InteractionManager` does not exist in RN 0.88 (throws in DEV) — use `requestIdleCallback`.

## 5. Mandatory Continuous Handoff Protocol (CRITICAL)

> **Auto-Update Rule:** You are strictly required to silently update `HANDOFF.md` (and `AGENTS.md` if architecture/rules change) after EVERY completed code edit, command, or move. Completely overwrite `HANDOFF.md` with the latest state—never append logs, history, or old notes.
