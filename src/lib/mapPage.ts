/**
 * The Pet Map page — assembled once, loaded into a WebView (Step: Milestone 2).
 *
 * WHY A WEBVIEW MAP: react-native-maps is no longer part of Expo Go (the
 * Expo team dropped its native map support from Expo Go in SDK 53 — verified
 * in expo/expo#33225), so a native MapView would crash on the device. The
 * accurate-map requirement ("real streets, no remaking") is met with Leaflet
 * 1.9.4 + real OpenStreetMap tiles inside react-native-webview, which IS
 * bundled in Expo Go. The whole map engine is vendored offline:
 *   assets/map/leaflet.js.bin   — Leaflet 1.9.4 (BSD-2-Clause, banner kept)
 *   assets/map/leaflet.css.bin  — Leaflet styles
 *   assets/map/page.js.bin      — our glue (pins, taps, fit-all)
 * Only the street TILES come from the network (tile.openstreetmap.org);
 * offline, the pins still render on the plain background and the page tells
 * the app so the app can show the "no internet" note.
 *
 * The three assets are read with the exact same proven path as the detector's
 * weight shards: Asset.fromModule -> downloadAsync -> localUri -> copy to
 * cache -> readAsStringAsync. The final HTML inlines everything; only data
 * (ids, numbers, species, base64 images — no user text) is injected.
 */
import { Asset } from "expo-asset";
import * as FileSystem from "expo-file-system/legacy";

import leafletCssAsset from "../../assets/map/leaflet.css.bin";
import leafletJsAsset from "../../assets/map/leaflet.js.bin";
import pageJsAsset from "../../assets/map/page.js.bin";
import type { Species } from "./database";

/** One pin on the map — a captured pal with coordinates. */
export interface MapMarkerData {
  id: string;
  lat: number;
  lng: number;
  species: Species;
  /** data:image/jpeg;base64,... thumbnail, or null (paw fallback pin). */
  img: string | null;
}

/** Where the phone is right now (drives the blue "you are here" dot). */
export interface MapUserData {
  lat: number;
  lng: number;
  accM: number | null;
}

const SHELL_DIR = `${FileSystem.cacheDirectory ?? ""}pp-map-shell/`;

async function readAssetText(id: number, name: string): Promise<string> {
  const asset = Asset.fromModule(id);
  if (!asset.downloaded) await asset.downloadAsync();
  if (!asset.localUri) throw new Error(`map asset unavailable: ${name}`);
  const target = `${SHELL_DIR}${name}`;
  await FileSystem.makeDirectoryAsync(SHELL_DIR, { intermediates: true }).catch(
    () => {}
  );
  await FileSystem.copyAsync({ from: asset.localUri, to: target });
  return FileSystem.readAsStringAsync(target, {
    encoding: FileSystem.EncodingType.UTF8,
  });
}

let shellPromise: Promise<{ css: string; js: string; page: string }> | null =
  null;

function loadShell(): Promise<{ css: string; js: string; page: string }> {
  if (!shellPromise) {
    shellPromise = (async () => ({
      css: await readAssetText(leafletCssAsset, "leaflet.css"),
      js: await readAssetText(leafletJsAsset, "leaflet.js"),
      page: await readAssetText(pageJsAsset, "page.js"),
    }))();
  }
  return shellPromise;
}

/**
 * Inline-script safety: a literal "</script" inside any inlined code would
 * close the <script> tag early and corrupt the page. None of our assets
 * contain it (scripts/map-page-test.cjs proves it), but the escape is kept
 * as a belt-and-braces guard — "<\/script" inside a JSON string parses back
 * to the same value, so this is lossless for the data blob too.
 */
function escapeScript(code: string): string {
  return code.replace(/<\/script/gi, "<\\/script");
}

/** Pin styles — species rings match the app palette (cat teal, dog accent). */
const APP_CSS = `
html, body { margin: 0; padding: 0; height: 100%; background: #EAE4D9;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
#map { width: 100%; height: 100%; }
.pp-pin-wrap { background: none; border: none; }
.pp-pin { width: 48px; height: 48px; border-radius: 50%;
  border: 3px solid #FFFFFF; box-sizing: border-box; overflow: hidden;
  background: #C9BBA8; transition: transform 0.18s ease; }
.pp-photo { width: 100%; height: 100%; object-fit: cover; display: block; }
.pp-cat { box-shadow: 0 0 0 2px #4FA3A5, 0 4px 10px rgba(18,16,13,0.35); }
.pp-dog { box-shadow: 0 0 0 2px #F08A3C, 0 4px 10px rgba(18,16,13,0.35); }
.pp-nophoto { display: flex; align-items: center; justify-content: center; }
.pp-nophoto.pp-cat { background: #4FA3A5; }
.pp-nophoto.pp-dog { background: #F08A3C; }
.pp-paw { width: 26px; height: 26px; }
.pp-selected { transform: scale(1.18); }
.leaflet-control-zoom { border: 1px solid rgba(63,46,34,0.15) !important;
  border-radius: 12px !important; overflow: hidden;
  box-shadow: 0 2px 8px rgba(18,16,13,0.12); }
.leaflet-control-zoom a { color: #3F2E22 !important; }
.leaflet-control-attribution { background: rgba(255,255,255,0.82) !important;
  color: #8A7565 !important; font-size: 10px !important; }
.leaflet-control-attribution a { color: #8A7565 !important; }
`;

/**
 * Build the complete HTML document for the map WebView. `dataJson` is a JSON
 * STRING of { markers: MapMarkerData[], user: MapUserData | null } — passed
 * as a string (not interpolated as an object literal) and parsed inside the
 * page, so no payload value can ever break out of the script context.
 */
export async function buildMapPageHtml(dataJson: string): Promise<string> {
  const { css, js, page } = await loadShell();
  return [
    "<!DOCTYPE html><html><head>",
    '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />',
    "<style>",
    css,
    "</style><style>",
    APP_CSS,
    "</style></head><body>",
    '<div id="map"></div>',
    "<script>window.__PP_DATA__=",
    escapeScript(dataJson),
    ";</script>",
    "<script>",
    escapeScript(js),
    "</script>",
    "<script>",
    escapeScript(page),
    "</script>",
    "</body></html>",
  ].join("");
}
