# HANDOFF.md — Live Session State

## 1. Current Goal

- Pet Spotter Live auto-initialization, offline detection, dynamic tracking + camera controls — implemented and sandbox-verified; awaiting on-device (Expo Go) confirmation before Step 4 (photo timestamp + GPS).

## 2. Working State

- Published to GitHub: `acielace/Pocket-Pals`, branch `main` (pushed with a user-provided PAT; the token is not stored in the repo, the remote, or git config — the push URL carried it inline only).
- `.gitignore` extended with `*.log` so dev-server logs never enter version control; `node_modules/`, `.expo/`, `dist/`, `expo-env.d.ts` were already ignored.
- `src/components/PetSpotterLive.tsx` (NEW): shared live-camera component — permission auto-request + fallback, centered idle focus box, pet tracking with synchronized percentage badge inside the box, continuous (no fixed-sleep) detection loop with AppState/blur/suspend gates, tap-to-focus ring + exposure slider (-100..+100, tap value to reset), pinch + zoom slider (0..1 hardware range).
- `src/app/index.tsx`: home screen hosts the Pet Spotter Live panel (variant "panel", camera active at app open, small capture button → /add); ScrollView layout.
- `src/app/add.tsx`: slimmed to capture chrome (shutter, sound toggle, confirm sheet) on PetSpotterLive variant "full"; loop suspends while confirm sheet open.
- `src/app/_layout.tsx`: `warmPetDetector()` pre-warms model at app startup.
- `src/lib/petDetector.ts`: offline-first model loading (bundled assets → spotter-model cache → network fallback), `warmPetDetector()` exported.
- `assets/models/ssd-mobilenetv2/` (NEW): model.json + 5 shards (~18.5 MB, bundled offline); model.json parsed OK (262 weight tensors, 5 shard paths without `.bin` — extension mapped in `rnFetch`).
- `metro.config.js` (NEW: `bin` assetExts), `src/types/asset-bin.d.ts` (NEW), `expo-asset` added to package.json, `AGENTS.md` + `HANDOFF.md` (NEW), `RUN-LOCALLY.md` updated for offline model + live view.
- Re-verified in sandbox on a fresh `npm install`: `npx tsc --noEmit` exit 0; `npx expo lint` exit 0; Metro bundle builds (HTTP 200, 17.9 MB) with PetSpotterLive/shard/shutter-sound strings present; expo-camera 58.0.14 source re-checked — no native exposure-compensation API (web only) and no native pinch (only an iOS barcode-scanning option), matching the AGENTS.md limits.
- Implemented but NOT yet device-verified: runtime camera behavior, tracking latency, offline detection in airplane mode, gesture feel.
- Planned (not implemented): GPS/time capture (Step 4), collection gallery (Step 5), entry edit/delete (Step 6), account system.

## 3. Blockers / Traps

- None blocking. Known platform limits (verified in expo-camera 58.0.14 source, documented in AGENTS.md): no point-of-interest focus, no native exposure compensation, no native pinch.
- Trap: curl-ing the Metro bundle without `?transform.routerRoot=src/app` returns a screenless "missing root" bundle — false alarm when smoke-testing.
- Trap: two mounted CameraViews conflict on Android — keep the blur-gated unmount in PetSpotterLive.
- User's local VS Code may show TS2307 for tfjs imports until `npm install` + "TypeScript: Restart TS Server" (zip ships without node_modules).

## 4. Immediate Next Step

- Clone `acielace/Pocket-Pals` locally (or `git pull` if already cloned), `npm install`, `npx expo start`, then test in Expo Go: app opens with live camera on home, model status reaches "Pet spotter live", box sits centered, follows a cat/dog within ~1s, returns to center, percentage rides the box; tap-to-focus + exposure slider appear on every tap; pinch/zoom slider work; capture flow unchanged.
- If confirmed, proceed to Step 4: attach timestamp + GPS to new entries in `src/app/add.tsx` (latitude/longitude/accuracyM fields already exist in `createEntry`).
