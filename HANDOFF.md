# HANDOFF.md — Live Session State

## 1. Current Goal

- Corrections round complete: camera removed from the Collection tab, Pet Spotter warm-up is startup-only (model load, no background camera), zoom is pinch-only, exposure feature fully removed. Verified in sandbox; awaiting on-device (Expo Go) confirmation before Step 4 (photo timestamp + GPS).

## 2. Working State

- Published to GitHub: `acielace/Pocket-Pals`, branch `main` (pushed with a user-provided PAT; the token is not stored in the repo, the remote, or git config — the push URL carried it inline only).
- `src/app/index.tsx` (Collection tab): camera-free — no PetSpotterLive, no `spotterPaused` state, no camera buttons. Header + milestone chip (text updated to "Pet Spotter warms up at launch") + empty-state collection card (CTA now points at the orange + button). Collection display preserved; gallery cards still arrive with Step 5.
- `src/components/PetSpotterLive.tsx`: single-surface live camera, no more `variant` prop (the dead "panel" variant, `onCapture` prop, and panel styles were deleted cleanly). EXPOSURE REMOVED COMPLETELY per user decision: slider, indicator, -100..+100 state, drag handlers, shared values, styles — all gone; auto exposure is untouched. ZOOM IS PINCH-ONLY: the slider UI + `handleZoomDrag` + `zoomTrack/zoomThumb/zoomFill` are gone; pinch stays the responder two-finger gesture (release after a pinch never fires tap-to-focus); a transient "Zoom N%" chip is readout feedback only and auto-hides. Detection loop, homing box + riding badge, tap-to-focus ring, permission flow (asked when the capture screen opens, never at startup), blur-gated CameraView unmount all unchanged.
- `src/app/add.tsx`: only consumer of PetSpotterLive (`cameraRef` + `suspended`, no variant prop); capture flow unchanged. Comments updated (pinch-to-zoom, no exposure).
- `src/app/_layout.tsx`: `warmPetDetector()` at startup — unchanged behavior, comments clarify it loads the model only (no camera, no background processes).
- `src/lib/petDetector.ts`: untouched. Offline-first singleton: bundled model.json (262 weight tensors) + 5 shards → document-folder cache `spotter-model/` → network fallback only.
- Sandbox verification (fresh `npm ci`): `npx tsc --noEmit` exit 0; `npx expo lint` exit 0; Metro bundle HTTP 200 (17.5 MB) via `/node_modules/expo-router/entry.bundle?...&transform.routerRoot=src/app`; bundle grep: new strings present ("Pet spotter live", "Pet Spotter warms up at launch", "Tap the orange + to open Pet Spotter", `warmPetDetector`), and ALL removed identifiers absent (`exposure*`, `zoomTrack/zoomThumb/zoomWrap`, `panelCapture`, `statusChipPanel`, `showExposureAt`, `handleZoomDrag`, `handleExposureDrag`).
- Offline model init re-verified with `scripts/offline-model-test.cjs` (new, zero-network): model.json parses (262 weight tensors), all 5 referenced shards bundled, loadGraphModel succeeds from local files through the phone's base64 path (6 local fetches), warm-up `executeAsync` OK, full `detect()` pass OK. NOTE: the bundled test photos are synthetic placeholders — the model correctly returns non-pet noise on them, so the test asserts pipeline execution, not pet classification on placeholder art.
- Implemented but NOT yet device-verified: pinch feel, permission timing, that the model chip shows "Pet spotter live" immediately on first camera open.
- Planned (not implemented): GPS/time capture (Step 4), collection gallery (Step 5), entry edit/delete (Step 6), account system.

## 3. Blockers / Traps

- None blocking. Known platform limits (verified in expo-camera 58.0.14 source, documented in AGENTS.md): no point-of-interest focus, no native pinch gesture (responder pinch is the implementation). Exposure is out of scope by user decision — do not repair, replace, or redesign it.
- Trap: curl-ing Metro needs the expo-router entry path AND `?transform.routerRoot=src/app` (`/index.bundle` 404s; a bare bundle without routerRoot renders "missing root").
- Trap: two mounted CameraViews conflict on Android — PetSpotterLive keeps the blur-gated unmount; the Collection tab must never mount a camera.
- User's local VS Code may show TS2307 for tfjs imports until `npm install` + "TypeScript: Restart TS Server" (repo ships without node_modules).

## 4. Immediate Next Step

- `git pull` (or fresh clone of `acielace/Pocket-Pals`), `npm install`, `npx expo start`, then test in Expo Go: app opens straight to a camera-free Collection tab; orange + opens the capture screen where the camera starts immediately with the status chip already "Pet spotter live" (model pre-warmed at startup); two-finger pinch zooms in/out smoothly with the "Zoom N%" chip flashing and NO slider anywhere; no exposure UI appears after tapping; tap ring, box tracking, and the shutter/confirm flow behave as before; leaving the capture screen releases the camera (check no camera indicator stays on).
- If confirmed, proceed to Step 4: attach timestamp + GPS to new entries in `src/app/add.tsx` (latitude/longitude/accuracyM fields already exist in `createEntry`).
