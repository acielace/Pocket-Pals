# HANDOFF.md — Live Session State

## 1. Current Goal

- Step 4 (timestamp + GPS capture) IMPLEMENTED in `src/app/add.tsx`, verified (tsc 0 / lint 0), awaiting push + on-device test. Speed round was device-confirmed earlier this session: `detect#1 in 2754ms` is the one-time GPU shader compile; steady state ~1.0–1.1s per detect (`detect#2 1079ms`, `detect#3 1015ms`, `detect#25 1108ms`). User said "you did good, let's move on to the next step".

## 2. Working State

- Published to GitHub: `acielace/Pocket-Pals`, branch `main`. Push helper (sandbox-side, not in repo): `scripts/push-to-github.sh` — worktree at remote head, root-layout paths, one-shot credential helper, never force-push; pass explicit `src:dst` pairs + `MSG=` for custom commit message. A GitHub PAT must be pasted per session (never stored anywhere — user asked twice, refused: public repo + permanent git history + never-store-credentials).
- STEP 4 DONE in code (this round, `src/app/add.tsx` + `app.json`):
  - TIME: `CapturedPhoto.takenAt` is stamped in `handleShutter` immediately BEFORE `takePictureAsync` (shutter time, not save time); `handleSpecies` now saves `takenAt: captured.takenAt`. `createdAt/updatedAt` remain save-time.
  - PLACE: `expo-location` foreground watch — `useFocusEffect` starts `watchPositionAsync({ accuracy: Balanced, timeInterval: 4000, distanceInterval: 5 })` ONLY when camera permission is already granted (`cameraReady` gate so the camera + location system dialogs never stack), `sub.remove()` on blur/unfocus (battery). After `requestForegroundPermissionsAsync` it also checks `hasServicesEnabledAsync` (master location toggle off → status "off", no hang). Latest fix in `locationRef` (plain ref, read at save); `locationStatus` (`locating | ready | off`) + `locationLabel` mirror it for the confirm sheet; `applyFix` is a stable `useCallback`, DEV log `[gps] fix lat, lon · ±N m`.
  - GRACEFUL DEGRADATION: permission denied / services off / no fix yet / watch error → entry saves with `latitude/longitude/accuracyM = null` (schema already supports it; `database.ts` UNTOUCHED per rule). Confirm sheet shows: ready → `25.0330, 121.5654 · ±8 m`; locating → "Getting your location — it will attach when it lands"; off → "Location unavailable — entry saves without it".
  - `app.json`: expo-location plugin now carries `locationWhenInUsePermission` text ("Pocket Pals uses your location to remember where you met each pet.") for future prebuilds; Expo Go behavior unchanged.
  - Airplane-mode note: GPS works offline (no network needed for a plain GPS fix); on Android in Expo Go the fused provider may take longer to converge without network — the "locating" state covers this and null coords are acceptable.
- DEVICE-CONFIRMED (previous round): startup phases all cooperative (idle gate +185ms → backends +9205ms → model ready +10896ms, no UI freeze reported); `detect#1 2754ms` = one-time shader compile (expected, cannot split in Expo Go); steady state ~1.1s/detect; 13×+ `tf.nonMaxSuppression() in webgl locks the UI thread` warnings = the NMS op BAKED INTO the exported SSD graph, runs once per detect inside the ~1.1s, NOT fixable at app level (needs a model re-export without baked-in post-processing — optional future item, priority LOW unless user wants sub-second detection).
- Verification this round (all green): `npx tsc --noEmit` exit 0; `npx expo lint` exit 0. (node_modules was recycled by the sandbox — restored via `npm ci` first. offline-model-test / zoom-math-test unaffected by this round; re-run before any detector change.)
- Planned next: Step 5 collection gallery (browse saved entries incl. new coords), Step 6 entry detail/edit/delete, Step 7 airplane-mode test. Optional future: model re-export without baked-in NMS.

## 3. Blockers / Traps

- None blocking. Traps carried over: two mounted CameraViews conflict on Android — keep the blur-gated unmount; Collection tab never mounts a camera. curl-ing Metro needs the expo-router entry path AND `?transform.routerRoot=src/app`. `InteractionManager` throws in RN 0.88 DEV — use `requestIdleCallback`. RNGH gesture callbacks touching refs trip `react-hooks/refs` — keep gesture state in shared values. The root layout's explicit `GestureHandlerRootView` is REQUIRED for pinch (expo-router does not provide one). Exposure is out of scope by user decision. Sandbox top-level scripts/ map to repo-root scripts/ when pushing. Sandbox recycles node_modules — run `npm ci` in `pocket-pals-app/` before tsc/lint.
- GitHub token handling: the PAT must be supplied fresh each session; never saved to any file.

## 4. Immediate Next Step

- Push this round, then on-device test (`git pull`, `npx expo start --clear`): (1) on first camera open Android shows the camera dialog then (after granting) the location dialog — never both at once; (2) confirm sheet shows live coords once GPS lands (`[gps] fix ...` in logs); (3) save a cat/dog → entry persists with photo + shutter time + coords (check via a future detail screen or `adb`/SQLite inspection in Step 5/6); (4) deny location or toggle system location off → entry still saves, sheet says "saves without it"; (5) pinch zoom + spotter still work (no regressions from the add.tsx edits).
- Then proceed to Step 5: collection gallery in `src/app/index.tsx`.
