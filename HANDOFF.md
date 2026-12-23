# HANDOFF.md — Live Session State

## 1. Current Goal

- Steps 6 AND 7 shipped together (user request "let's now do step 6 and 7 at the same time"): Step 6 = edit species/note from the detail sheet; Step 7 = airplane-mode readiness (code audit + one hardening fix) — the actual airplane-mode run is the user's device test, checklist in §4. Verified (tsc 0 / lint 0 / offline-model-test PASS / zoom-math PASS), pushed, awaiting on-device test.

## 2. Working State

- Published to GitHub: `acielace/Pocket-Pals`, branch `main`. Push helper (sandbox-side, not in repo): `scripts/push-to-github.sh` — pass explicit `src:dst` pairs + `MSG=` env. PAT pasted fresh per session (never stored). Commit history: 5ea10a0 (Step 5 gallery+delete), 9b925f3 (Step 4 GPS/time), d025d8a (speed round), ecdd3ff (device round 1).
- STEP 6 DONE (this round):
  - `database.ts` additive: `updateEntry(id, { species?, note? })` — SET clause built from whichever fields are passed (an emptied note really saves as NULL; a COALESCE would have kept the old one), `updated_at` always refreshed, values are bound parameters. Schema + seeds untouched.
  - `index.tsx` detail sheet: "Edit entry" button (hidden while delete-confirm is armed) → edit mode: "Which was it?" species toggle (two pill buttons, teal/orange fill), "Note (optional)" TextInput (multiline, maxLength 300, empty → NULL), Save/Cancel. Save → `updateEntry` → one `updated` Entry refreshes BOTH the grid (badge colors swap cat=teal / dog=accent) and the open snapshot; back to read mode. Only species/note are editable — photo, time, place are captured facts (design intent, stated in the file header). Blur closes any in-progress edit.
- STEP 7 DONE code-side (this round):
  - OFFLINE AUDIT: model + shards bundled (`rnFetch` steps 1-2 are pure local), photos bundled (`seed:`) or local files, SQLite local, GPS is radio-independent (airplane mode does NOT disable GPS; only the master location toggle does — `hasServicesEnabledAsync` already handles that), no analytics/crash/reporting, no other fetch calls anywhere in src/.
  - HARDENING FIX in `petDetector.ts`: the last-resort NETWORK fallback in `rnFetch` (step 3) was `downloadAsync` with NO timeout — on "Wi-Fi on, no internet" it could hang the model-load promise forever, and a timed-out PARTIAL file would poison the document-folder cache (fast path would later serve a corrupt shard). Now wrapped in a `withTimeout` helper (8s) that rejects, and the partial download is ERASED before throwing; the outer catch degrades to the centered idle box as designed. Bundled path (the one devices actually take) is untouched.
  - Verification: `npx tsc --noEmit` 0; `npx expo lint` 0; `node scripts/offline-model-test.cjs` PASS (42ms load, full detect pipeline on bundled weights, zero network); `node scripts/zoom-tracking-math-test.cjs` PASS. Sandbox node_modules had been recycled again — `npm ci` first.
  - DEV caveat that shapes the device test: in DEV, Expo Go fetches the JS bundle from Metro at launch, so the app must be loaded BEFORE airplane mode goes on; once loaded it runs fully offline. A reload while offline will fail to reach Metro (expected, not a bug) — a release build would launch offline (future milestone).
- Earlier device-confirmed: steady-state detect ~1.0–1.1s; first detect ~2.7s one-time shader compile; baked-in NMS warning is DEV noise inside that 1.1s (fix = model re-export, optional/LOW).
- Milestone board after this round: Steps 1–6 code-complete; Step 7 = device test only.

## 3. Blockers / Traps

- None blocking. Traps carried over: two mounted CameraViews conflict on Android — keep the blur-gated unmount; Collection tab never mounts a camera. curl-ing Metro needs the expo-router entry path AND `?transform.routerRoot=src/app`. `InteractionManager` throws in RN 0.88 DEV — use `requestIdleCallback`. RNGH gesture callbacks touching refs trip `react-hooks/refs` — keep gesture state in shared values. The root layout's explicit `GestureHandlerRootView` is REQUIRED for pinch. Exposure is out of scope by user decision. Sandbox top-level scripts/ map to repo-root scripts/ when pushing. Sandbox recycles node_modules — run `npm ci` in `pocket-pals-app/` before tsc/lint.
- GitHub token handling: the PAT must be supplied fresh each session; never saved to any file.

## 4. Immediate Next Step

- USER DEVICE TEST — Steps 5+6+7 in one run (`git pull`, `npx expo start --clear`):
  1. Online: load the app in Expo Go; Collection shows seed cards + any old captures.
  2. Turn AIRPLANE MODE ON (leave the system Location toggle untouched).
  3. Camera: box still lands (~2.5s first detect), capture a pal; confirm sheet — GPS may converge slower without A-GPS ("Getting your location…" until it lands; entry saves without it if not).
  4. Collection: new card appears; tap it — verify "Met on …" (real time), coords ± accuracy; Delete → confirm → gone.
  5. Edit: tap a card → Edit entry → switch species → Save changes (badge color flips) → Edit again → type a note → Save → note shows. Also clear the note → Save → it disappears.
  6. Do NOT reload the app while airplane mode is on (Metro unreachable in DEV).
  7. Airplane off → reload → send `[spotter]`/`[gps]` logs if anything was off.
- Remaining plan: Milestone 1 is DONE after this test. Next milestone options: map view of coords, accounts/sync prep, release build for a true offline launch.
