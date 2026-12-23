# HANDOFF.md — Live Session State

## 1. Current Goal

- MILESTONE 2 (Pet Map) code-complete this round: every pal's photo pinned on REAL OpenStreetMap streets at the coordinates Step 4 captured. Verified (tsc 0 / lint 0 / map-page-test 13/13 PASS), pushed, awaiting on-device test (checklist in §4). Milestone 1 (Steps 1–7: skeleton, SQLite, camera+Pet Spotter, time+GPS, gallery+delete, edit species/note, airplane-mode proofing) is DONE code-side; its final on-device run can be combined with the map test.

## 2. Working State

- Published to GitHub: `acielace/Pocket-Pals`, branch `main`. Push helper (sandbox-side, not in repo): `scripts/push-to-github.sh` — pass explicit `src:dst` pairs + `MSG=` env. PAT pasted fresh per session (never stored). Commit history: 06a0df4 (Steps 6+7: editing + airplane proofing), 5ea10a0 (Step 5 gallery+delete), 9b925f3 (Step 4 GPS/time).
- WHY A WEBVIEW MAP (decision record): react-native-maps was REMOVED from Expo Go (Expo team, expo/expo#33225 — Android map support dropped in SDK 53; MapView in Expo Go crashes with "Cannot read property 'bubblingEventTypes' of null"). react-native-webview IS bundled in Expo Go (SDK 58 docs). The user requirement "map must be accurate, no remaking" is met with Leaflet 1.9.4 + real OpenStreetMap tiles — no API keys anywhere.
- MAP ENGINE IS BUNDLED OFFLINE: `assets/map/leaflet.js.bin` (Leaflet 1.9.4, 148 KB, BSD-2-Clause banner kept), `leaflet.css.bin`, `page.js.bin` (our glue, ES5, no user text). Loaded with the exact proven asset path from petDetector: `Asset.fromModule` → `downloadAsync` → `localUri` → copy to cache → `readAsStringAsync`. `buildMapPageHtml(dataJson)` inlines everything into one HTML string for `WebView source={{html}}`. Only street TILE images need internet.
- `src/lib/mapPage.ts`: assembler + `MapMarkerData`/`MapUserData` types + pin CSS (48px circular photo pins, species rings cat=teal/dog=accent matching the collection badges, paw-glyph fallback when a thumbnail fails, OSM attribution, Leaflet zoom buttons bottom-left). `escapeScript` guards `</script` (assets verified clean; hostile payload round-trips — scripts/map-page-test.cjs).
- `src/lib/mapThumbnails.ts`: 112px JPEG base64 pin photos via `manipulateAsync` (same API as the capture pipeline; works for both seed require()-assets and file:// captures), cached per photo_uri for the session.
- `src/app/map.tsx`: the screen. Root Stack route `/map` (NOT a bottom tab — 3 tabs would collide with the center + button). Entry point = "Pet Map" pill button in the Collection header. Data flow: `useFocusEffect` reloads `listEntries()` → markers (with thumbnails) pushed into the page via `injectJavaScript` (`window.__ppSetData("...")`) — the WebView NEVER remounts, pan/zoom survives. Page posts back: `ready` (flush pending payload), `tap` (opens the RN detail card: photo, species pill, "Met on …", where ± accuracy, note, close), `maptap` (closes card + deselects), `tiles` error/ok (RN "no internet" note; pins still render on the plain background). "Show all" button → `__ppFitAll()` (fitBounds pad 0.28; single pin → zoom 16; none → Taipei view). User "you are here" dot is SILENT: `getForegroundPermissionsAsync` only (never asks from the map) + one-shot `getCurrentPositionAsync` → blue dot + accuracy circle. `subtitle` shows live counts ("N pals pinned where you met them · M without a spot").
- TYPING TRAP FIXED: react-native-webview 14.0.1 root types are broken (`WebView<P = undefined>` collapses props to `never`; JSX rejects every prop). map.tsx retypes the import as `new (props: WebViewProps) => Component<WebViewProps> & WebViewHandle` — same class at runtime, matches the package's own lib/WebView.d.ts. Do not remove the cast; never patch node_modules.
- NAV: BottomNav now FADES the underline out on non-tab routes (previously it stayed stale over the last tab when a non-tab screen showed the bar, e.g. /map). `_layout.tsx` registers `<Stack.Screen name="map" />`. Collection milestone chip updated to "Milestone 2 · your pals, pinned where you met them".
- Verification this round: `npx tsc --noEmit` 0; `npx expo lint` 0; `node scripts/map-page-test.cjs` 13/13 PASS (Leaflet bundle identity, script-block safety, page contract, hostile-payload round trip; resolves assets in both repo-checkout and sandbox layouts). Sandbox node_modules had been recycled — `npm ci` first.
- User setup after pulling: `npm install` (two new deps: `react-native-webview` 14.0.1 exact-pinned by expo install, `leaflet` devDependency), then `npx expo start --clear`.

## 3. Blockers / Traps

- None blocking. Traps carried over + new:
  - react-native-maps must NEVER be added while testing via Expo Go (crashes — see decision record above).
  - react-native-webview 14.0.1 typing cast in map.tsx is load-bearing (see §2).
  - The map page payload must stay free of user text (only ids/numbers/species/base64) — injection-surface rule.
  - OSM attribution in page.js.bin is a license requirement — never remove.
  - Two mounted CameraViews conflict on Android — keep the blur-gated unmount; Collection/Map tabs never mount a camera.
  - curl-ing Metro needs the expo-router entry path AND `?transform.routerRoot=src/app`. `InteractionManager` throws in RN 0.88 DEV — use `requestIdleCallback`. The root layout's explicit `GestureHandlerRootView` is REQUIRED for pinch. Exposure is out of scope by user decision. Sandbox recycles node_modules — `npm ci` in `pocket-pals-app/` before tsc/lint. Sandbox top-level scripts/ map to repo-root scripts/ when pushing.
- GitHub token handling: the PAT must be supplied fresh each session; never saved to any file.

## 4. Immediate Next Step

- USER DEVICE TEST — Milestone 2 (can be combined with the pending Milestone 1 run). `git pull`, `npm install`, `npx expo start --clear`:
  1. Online: Collection header now has a "Pet Map" button — tap it. Real Taipei streets (OpenStreetMap) should load with 4 seed pins (circular photos, teal/orange rings) near Taipei 101/Zealand area.
  2. Tap a pin: it pops bigger and the detail card slides up — photo, Cat/Dog pill, "Met on …", "Where · 25.0330, 121.5654 · ±8 m", note. X (or tap empty map) closes it.
  3. Drag/pinch the map — real streets pan and zoom. "Show all" refits every pin. If location permission was granted before, a blue "you are here" dot appears (no new permission dialog).
  4. Capture a NEW pal with location on → confirm species → Collection → Pet Map: the new pin sits at the capture spot. Tap it — the card shows the exact time and ± accuracy from Step 4.
  5. Step 6 link-up: Edit entry → switch species → Save → the pin's ring color flips (teal↔orange). Delete a pal → its pin disappears from the map.
  6. Airplane mode: load the app FIRST (DEV bundle from Metro), then airplane mode ON → open the map: pins still show on the plain background with the "No internet — the streets can't load right now" note; airplane OFF → tiles fill back in.
  7. Anything off: send a screenshot plus the Metro logs.
- Future options: offline tile caching for the map (airplane-mode streets), accounts/sync prep, release build for a true offline launch, model re-export to drop the baked-in NMS (low priority).
