/**
 * Pet Map page-shell integrity test (mirrors src/lib/mapPage.ts assembly).
 *
 * Proves, with zero network and zero device:
 *   1. the three vendored map assets exist and are the real thing
 *      (Leaflet 1.9.4 bundle, Leaflet stylesheet, our page glue);
 *   2. nothing inside them can break out of an inline <script> block
 *      (the "</script" escape is a no-op on the shipped assets);
 *   3. the assembled HTML wires every contract the RN side relies on:
 *      window.__PP_DATA__ + __ppSetData / __ppFitAll / __ppSelect;
 *   4. a hostile payload (a "</script>" inside a marker id) survives the
 *      assembly and round-trips through JSON.parse intact.
 *
 * Run: node scripts/map-page-test.cjs
 */
const fs = require("fs");
const path = require("path");

// Works both in the repo checkout (<repo>/scripts/...) and in the sandbox
// layout (…/scripts next to the pocket-pals-app/ project folder).
function resolveAppRoot() {
  const candidates = [
    path.join(__dirname, ".."), // repo checkout
    path.join(__dirname, "..", "pocket-pals-app"), // sandbox layout
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "assets", "map", "page.js.bin"))) {
      return dir;
    }
  }
  throw new Error("cannot locate assets/map — run from the repo checkout");
}

const ASSETS = path.join(resolveAppRoot(), "assets", "map");

let failures = 0;
function check(label, ok) {
  console.log((ok ? "PASS" : "FAIL") + "  " + label);
  if (!ok) failures++;
}

const js = fs.readFileSync(path.join(ASSETS, "leaflet.js.bin"), "utf8");
const css = fs.readFileSync(path.join(ASSETS, "leaflet.css.bin"), "utf8");
const page = fs.readFileSync(path.join(ASSETS, "page.js.bin"), "utf8");

check("leaflet.js.bin is the Leaflet 1.9.4 bundle", js.includes("Leaflet 1.9.4"));
check("leaflet.css.bin has the map styles", css.includes(".leaflet-pane") && css.includes(".leaflet-map-pane"));
check("page.js.bin boots and posts ready", page.includes('"ready"') && page.includes("boot"));
for (const fn of ["__ppSetData", "__ppFitAll", "__ppSelect", "__ppDeselect"]) {
  check(`page.js.bin exposes ${fn}`, page.includes(fn));
}
check(
  "no asset can break out of an inline <script> block",
  [js, css, page].every((s) => !s.toLowerCase().includes("</script"))
);

/* --- mirrors mapPage.ts (keep in sync) --- */
function escapeScript(code) {
  return code.replace(/<\/script/gi, "<\\/script");
}
function assemble(dataJson) {
  return [
    "<!DOCTYPE html><html><head>",
    '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />',
    "<style>", css, "</style></head><body>",
    '<div id="map"></div>',
    "<script>window.__PP_DATA__=", escapeScript(dataJson), ";</script>",
    "<script>", escapeScript(js), "</script>",
    "<script>", escapeScript(page), "</script>",
    "</body></html>",
  ].join("");
}

const emptyHtml = assemble(JSON.stringify({ markers: [], user: null }));
check(
  "assembled page wires __PP_DATA__ + Leaflet + glue",
  emptyHtml.includes('window.__PP_DATA__={"markers":[],"user":null}') &&
    emptyHtml.includes("L.tileLayer") &&
    emptyHtml.includes("__ppSetData")
);
check(
  "exactly 3 inline script blocks in the assembled page",
  emptyHtml.split("</script>").length === 4
);

// Hostile payload: a marker id that itself contains "</script>".
const hostileId = 'a"b</script>c';
const hostileHtml = assemble(
  JSON.stringify({
    markers: [{ id: hostileId, lat: 25.033, lng: 121.5654, species: "cat", img: null }],
    user: null,
  })
);
check(
  "hostile payload adds no extra script closers",
  hostileHtml.split("</script>").length === 4
);
const dataMatch = hostileHtml.match(/window\.__PP_DATA__=([\s\S]*?);<\/script>/);
check("data blob is extractable from the assembled page", dataMatch !== null);
if (dataMatch) {
  let roundTripOk = false;
  try {
    const parsed = JSON.parse(dataMatch[1]);
    roundTripOk = parsed.markers[0].id === hostileId;
  } catch (e) {
    roundTripOk = false;
  }
  check("hostile id round-trips through escape + JSON.parse intact", roundTripOk);
}

console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
