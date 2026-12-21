# HANDOFF.md — Live Session State

## 1. Current Goal

- Device round 1 fixes PUSHED to GitHub (see §2 head): (a) GestureDetector red error on capture screen — fixed with an explicit root GestureHandlerRootView; (b) startup still lagged/freezing — model load de-blocked further (lazy model.json eval) and the unsplittable warm-up inference moved into the camera's first detect. Awaiting on-device (Expo Go) retest.

## 2. Working State

- Published to GitHub: `acielace/Pocket-Pals`, branch `main`, head = "Device round 1: root GestureHandlerRootView + startup de-block" (device fixes on top of performance round `73fd5e1`). Push helper (sandbox-side, not in repo): `scripts/push-to-github.sh` — worktree at remote head, root-layout paths, one-shot credential helper, never force-push. A GitHub PAT must be pasted per session (never stored anywhere).
- REPO LAYOUT GOTCHA: remote main has the APP AT THE REPO ROOT; sandbox nests it under `pocket-pals-app/` (and verification scripts under sandbox-top `scripts/`, mapped to repo-root `scripts/`). Never force-push.
- DEVICE ROUND 1 FINDINGS (user's Expo Go run, Windows host):
  - RED ERROR `GestureDetector must be used as a descendant of GestureHandlerRootView` — the old assumption that expo-router's StackView provides one is FALSE. FIXED in `src/app/_layout.tsx`: whole app wrapped in `<GestureHandlerRootView style={{flex:1}}>`. Do not remove it; AGENTS §3 records the rule.
  - "Still lagging/freezing on startup" — root cause analysis: (1) `model.json` was a STATIC import in petDetector.ts, so the multi-megabyte module was evaluated at launch, BEFORE the idle gate could run; (2) the warm-up inference is a single second-plus JS task that cannot be split by any yielding scheme. FIXES in `src/lib/petDetector.ts`: model.json is now dynamically imported INSIDE the load (between yields); warm-up inference REMOVED from startup and primes lazily on the first `detect()` call (inside the camera, where the live native preview + animated box hide the cost). Model LOAD still happens at startup (idle-gated + yielding, as before) so the camera opens with the model ready.
- `src/lib/petDetector.ts` (EDITED): dynamic `import(".../model.json")` with `default ?? module` fallback; module-level `bundledModelJson` consumed by `rnFetch`; `primed` flag + one-time zero-tensor warm-up at the top of `detect()` (int32 tensor, same as before); DEV-only `[spotter] <phase> at +Nms` timing marks (idle gate, backends registered, libraries evaluated, tf.ready backend=, model.json evaluated, loadGraphModel done, warm-up inference) — keep them `__DEV__`-guarded, they attribute any remaining stutter to one named phase.
- `src/components/PetSpotterLive.tsx` (EDITED): comment-only update in the detection loop (model pre-warm wording). No behavior change — pinch + tracking as shipped in `73fd5e1`.
- Verification done (all green): `npx tsc --noEmit` exit 0; `npx expo lint` exit 0; `node scripts/offline-model-test.cjs` PASS (offline loadGraphModel 33ms, warm-up executeAsync OK, detect pipeline OK); `node scripts/zoom-tracking-math-test.cjs` PASS; Metro entry bundle HTTP 200 (15.6MB) with GestureHandlerRootView/new marks present and the 3 `InteractionManager` hits confirmed harmless (RN removal stub ×2 + one comment).
- Known trade-off to communicate: the FIRST detection after opening the camera now includes the one-time warm-up inference, so the first pet box may appear ~1s later than subsequent ones; in exchange, app launch never runs inference at all.
- NOT verifiable in sandbox (needs Expo Go on device): whether launch is now actually smooth (phase logs will tell us where any remaining stutter lives), pinch feel with the root view in place, first-detection warm-up lag.
- Planned (not implemented): GPS/time capture (Step 4), collection gallery (Step 5), entry edit/delete (Step 6), account system.

## 3. Blockers / Traps

- None blocking. Traps carried over: two mounted CameraViews conflict on Android — keep the blur-gated unmount; Collection tab never mounts a camera. curl-ing Metro needs the expo-router entry path AND `?transform.routerRoot=src/app`. `InteractionManager` throws in RN 0.88 DEV — use `requestIdleCallback`. RNGH gesture callbacks touching refs trip `react-hooks/refs` — keep gesture state in shared values. Exposure is out of scope by user decision. User's local VS Code may show TS2307 for tfjs imports until `npm install` + "TypeScript: Restart TS Server". Sandbox top-level scripts/ map to repo-root scripts/ when pushing.
- GitHub token handling: the PAT must be supplied fresh each session (user pastes it in chat); it is never saved to any file (user asked twice — refused: repo is public + git history is permanent + never-store-credentials rule). `scripts/push-to-github.sh` consumes it via a one-shot credential helper and deletes it after the push.

## 4. Immediate Next Step

- Device retest in Expo Go (`git pull`, `npx expo start --clear`): confirm (1) no GestureDetector red error and pinch zooms the preview from the very first pinch; (2) launch and tab switching stay responsive (watch the Metro console for `[spotter]` phase timings — send them back if anything still stutters; they name the exact phase); (3) opening the camera still yields a live preview with the box appearing after ~1s on the first pet, then tracking normally.
- If any phase log shows a long block (e.g. loadGraphModel > 1s), next lever: defer that phase similarly or shrink it. If pinch gain feels wrong, tune the 0.5 constant in PetSpotterLive `.onUpdate`.
- After device confirmation: proceed to Step 4 (timestamp + GPS in `src/app/add.tsx`).
