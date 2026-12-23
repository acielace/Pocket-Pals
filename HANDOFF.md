# HANDOFF.md — Live Session State

## 1. Current Goal

- Step 5 (collection gallery + delete) IMPLEMENTED in `src/app/index.tsx` (+ additive `database.ts` APIs, new TrashIcon), verified (tsc 0 / lint 0), pushed, awaiting on-device test. The user pulled the delete feature forward into Step 5 explicitly so they can remove test captures — they couldn't previously SEE where saved entries went, so the gallery is also the verification surface for Step 4's time/GPS data.

## 2. Working State

- Published to GitHub: `acielace/Pocket-Pals`, branch `main`. Push helper (sandbox-side, not in repo): `scripts/push-to-github.sh` — pass explicit `src:dst` pairs + `MSG=` env. PAT pasted fresh per session (never stored). Last commits: 9b925f3 (Step 4 GPS/time), d025d8a (speed round), ecdd3ff (device round 1).
- STEP 5 DONE in code (this round):
  - `src/app/index.tsx` REWRITTEN: gallery from `listEntries()` — 2-column wrapping flex row of photo cards (NOT FlatList-in-ScrollView; collections are small). Card = square photo via `resolvePhotoSource` + species badge (cat=teal/dog=accent) + local-time chip "Dec 23 · 09:14". Tap → in-screen detail sheet (scrim + card): full photo, "Met on Dec 23, 2025 at 09:14" (local time), place line (coords ± accuracy or "no place saved (location was off or hadn't landed yet)"), optional note, TWO-STEP delete (arm → confirm "Delete for good? The photo is removed from this phone too." → executes). `useFocusEffect` reloads on focus (saving a pal then switching tabs shows it immediately) and closes the detail sheet on blur. `entries === null` shows nothing (no empty-card flash); `[]` shows the existing empty card (its outdated "gallery arrives in Step 5" note removed).
  - `database.ts` ADDITIVE only (schema + seeds untouched): `listEntries()` (SELECT * WHERE deleted=0 ORDER BY taken_at DESC, created_at DESC), `softDeleteEntry(id)` (UPDATE deleted=1 + updated_at; rows are NEVER hard-DELETEd — future sync needs them), private `EntryRow` + `rowToEntry()` (snake_case → Entry, deleted 0/1 → boolean). AGENTS.md "never modify database.ts" rule was re-scoped to schema+seeds; additive APIs following the pattern are allowed.
  - `photoStore.deletePhoto(uri)` already guards on `documentDirectory`, so deleting a real capture erases the jpg in `pocket-pals/` while `seed:...` bundled photos are never touched.
  - `Icons.tsx`: added `TrashIcon` (stroke trash can, matches existing icon style).
  - DANGER colors (`#B3402A` / soft / tint) are LOCAL constants in index.tsx — theme.ts untouched per rule.
  - Milestone chip text updated to "Step 5 of 7 — your collection lives on this phone".
- STEP 4 (previous round, device-UNVERIFIED): `takenAt` stamped at shutter; foreground GPS watch in add.tsx (cameraReady-gated, blur-removed, services check, graceful nulls); confirm sheet shows coords ± accuracy. The user could not verify time/GPS until now — the Step 5 detail sheet is exactly where they'll see it.
- Device-confirmed earlier: steady-state detect ~1.0–1.1s (`detect#2 1079ms`, `detect#3 1015ms`, `detect#25 1108ms`), first detect 2754ms = one-time shader compile; baked-in NMS warning is DEV noise + part of that 1.1s (fix = model re-export, optional future item, LOW priority).
- Verification this round (all green): `npx tsc --noEmit` exit 0; `npx expo lint` exit 0. Sandbox had recycled node_modules — restored with `npm ci` in `pocket-pals-app/` first. offline-model-test / zoom-math-test unaffected (no detector/gesture changes).
- Planned next: Step 6 entry detail edit (species/note) — delete already shipped in Step 5; Step 7 airplane-mode end-to-end test.

## 3. Blockers / Traps

- None blocking. Traps carried over: two mounted CameraViews conflict on Android — keep the blur-gated unmount; Collection tab never mounts a camera. curl-ing Metro needs the expo-router entry path AND `?transform.routerRoot=src/app`. `InteractionManager` throws in RN 0.88 DEV — use `requestIdleCallback`. RNGH gesture callbacks touching refs trip `react-hooks/refs` — keep gesture state in shared values. The root layout's explicit `GestureHandlerRootView` is REQUIRED for pinch. Exposure is out of scope by user decision. Sandbox top-level scripts/ map to repo-root scripts/ when pushing. Sandbox recycles node_modules — run `npm ci` in `pocket-pals-app/` before tsc/lint.
- GitHub token handling: the PAT must be supplied fresh each session; never saved to any file.

## 4. Immediate Next Step

- On-device test (`git pull`, `npx expo start --clear`): (1) Collection tab shows the 4 seed cards immediately (seed photos resolve via require numbers); (2) capture a real pal → switch to Collection → card appears with its local time chip; (3) tap it → detail sheet shows "Met on …", coords ± accuracy (or the no-place fallback), note; (4) Delete → confirm → card disappears AND the jpg file is gone from `pocket-pals/`; (5) deleting a seed card hides it (photo bundled, row soft-deleted); (6) Stats tab counts should drop after deletes; (7) no regressions: camera, pinch, spotter, GPS chip on confirm sheet.
- Then Step 6: edit species/note from the detail sheet (delete already done), then Step 7 airplane-mode end-to-end.
