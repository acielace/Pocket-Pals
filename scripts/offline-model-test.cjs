/**
 * OFFLINE initialization test for the bundled Pet Spotter model.
 *
 * Mirrors petDetector.ts's CURRENT load path with ZERO network access:
 *  - model.json    -> read straight from assets/models/ssd-mobilenetv2/
 *  - weight shards -> read as DIRECT BYTES, the same shape the phone gets
 *    from the native `File.bytes()` API (no base64, no JS decode loop)
 *  - base64ToBytes is still checked separately because the JPEG detection
 *    frames (small, from manipulateAsync) decode through it
 *  - runtime import surface mirrors the app: tfjs-core + tfjs-converter +
 *    an explicit CPU backend registration (the phone gets cpu+webgl from
 *    the tfjs-react-native platform module)
 *
 * Verifies: model.json parses, shard names match the bundled files,
 * loadGraphModel succeeds offline, warm-up executeAsync works, and a real
 * JPEG runs through the full detect() pipeline. This script never fetches.
 */
const tfcore = require("/home/z/my-project/pocket-pals-app/node_modules/@tensorflow/tfjs-core");
const tfconv = require("/home/z/my-project/pocket-pals-app/node_modules/@tensorflow/tfjs-converter");
require("/home/z/my-project/pocket-pals-app/node_modules/@tensorflow/tfjs-backend-cpu");
const jpeg = require("/home/z/my-project/pocket-pals-app/node_modules/jpeg-js");
const fs = require("node:fs");
const { execSync } = require("node:child_process");
const { performance } = require("node:perf_hooks");

const MODEL_DIR = "/home/z/my-project/pocket-pals-app/assets/models/ssd-mobilenetv2";
const tf = tfcore;

// --- exact copy of the phone's base64ToBytes (JPEG frame path) ------------
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function base64ToBytes(base64) {
  const clean = base64.replace(/[^A-Za-z0-9+/]/g, "");
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4) - padding);
  let outIndex = 0;
  let buffer = 0;
  let bits = 0;
  for (const ch of clean) {
    const value = B64.indexOf(ch);
    if (value < 0) continue;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[outIndex++] = (buffer >> bits) & 0xff;
    }
  }
  return out;
}

// --- offline-only fetch look-alike (same branches as petDetector.ts) ------
let fetchCalls = 0;
async function offlineFetch(path) {
  fetchCalls++;
  if (path.endsWith(".json")) {
    const json = JSON.parse(fs.readFileSync(`${MODEL_DIR}/model.json`, "utf8"));
    return { ok: true, status: 200, json: async () => json };
  }
  const fileName = path.split("/").pop() ?? "weights.bin";
  const cachedName = fileName.endsWith(".bin") ? fileName : `${fileName}.bin`;
  const target = `${MODEL_DIR}/${cachedName}`;
  if (!fs.existsSync(target)) {
    throw new Error(`offline test: missing bundled shard ${cachedName}`);
  }
  // Phone path: native bytes via File.bytes() — read the file directly.
  const bytes = new Uint8Array(fs.readFileSync(target));
  const onDisk = fs.statSync(target).size;
  if (bytes.length !== onDisk) {
    throw new Error(`bytes length mismatch: ${bytes.length} vs ${onDisk}`);
  }
  return {
    ok: true,
    status: 200,
    json: async () => ({}),
    arrayBuffer: async () =>
      bytes.byteLength === bytes.buffer.byteLength
        ? bytes.buffer
        : bytes.slice().buffer,
  };
}

async function main() {
  // 0. base64ToBytes still decodes correctly for the JPEG frame path
  //    (compared against Node's own decoder on a few sizes).
  for (const n of [0, 1, 2, 3, 31, 999, 4097]) {
    const buf = Buffer.alloc(n, (n * 7 + 3) % 256);
    const decoded = base64ToBytes(buf.toString("base64"));
    if (Buffer.compare(Buffer.from(decoded), buf) !== 0) {
      throw new Error(`base64ToBytes mismatch at ${n} bytes`);
    }
  }
  console.log("base64ToBytes (JPEG frame path): correct vs Node decoder on 7 sizes");

  // 1. Structural check of the bundled manifest (tfjs format:
  //    weightsManifest = [{ paths: [...], weights: [...] }]).
  const manifest = JSON.parse(fs.readFileSync(`${MODEL_DIR}/model.json`, "utf8"));
  const groups = manifest.weightsManifest ?? [];
  const referenced = groups.flatMap((g) => g.paths ?? []).map((n) => (n.endsWith(".bin") ? n : `${n}.bin`));
  const totalWeights = groups.reduce((n, g) => n + (g.weights?.length ?? 0), 0);
  console.log(`model.json parsed: modelTopology=${!!manifest.modelTopology}, weight tensors=${totalWeights}, referenced shards=${[...new Set(referenced)].join(", ")}`);
  const bundled = fs.readdirSync(MODEL_DIR).filter((f) => f.endsWith(".bin"));
  const missing = [...new Set(referenced)].filter((n) => !bundled.includes(n));
  if (missing.length) throw new Error(`shards referenced by model.json but not bundled: ${missing.join(", ")}`);
  console.log(`all ${new Set(referenced).size} referenced shards are bundled`);

  // 2. tf.ready (CPU in Node — the phone picks rn-webgl first, CPU fallback).
  let t0 = performance.now();
  await tf.ready();
  console.log(`tf.ready() -> backend "${tf.getBackend()}" in ${(performance.now() - t0).toFixed(0)}ms`);

  // 3. Load the model with the offline-only fetch (no network anywhere).
  const { ObjectDetection } = require("/home/z/my-project/pocket-pals-app/node_modules/@tensorflow-models/coco-ssd");
  t0 = performance.now();
  const model = await tfconv.loadGraphModel("file:///bundled/model.json", { fetchFunc: offlineFetch });
  console.log(`offline loadGraphModel OK in ${(performance.now() - t0).toFixed(0)}ms (fetch calls: ${fetchCalls})`);

  // 4. Warm-up exactly like petDetector.ts (int32 pixels).
  t0 = performance.now();
  const zero = tf.zeros([1, 300, 300, 3], "int32");
  const warm = await model.executeAsync(zero);
  await Promise.all(warm.map((t) => t.data()));
  warm.forEach((t) => t.dispose());
  zero.dispose();
  console.log(`warm-up executeAsync OK in ${(performance.now() - t0).toFixed(0)}ms`);

  // 5. Full detect() pass on a bundled test photo. The photos are synthetic
  //    placeholders, so we assert the pipeline runs and returns results
  //    (scores/classes are meaningless on placeholder art) — real-photo
  //    accuracy was verified earlier on device-style photos.
  const detector = new ObjectDetection("lite_mobilenet_v2");
  detector.model = model;
  const src = "/home/z/my-project/pocket-pals-app/assets/test-photos/cat-1.png";
  const jpg = "/tmp/pp-offline-cat.jpg";
  execSync(`python3 -c "from PIL import Image; im=Image.open('${src}'); im.thumbnail((480,480)); im.save('${jpg}', quality=80)"`);
  const bytes = new Uint8Array(fs.readFileSync(jpg));
  const raw = jpeg.decode(bytes, { useTArray: true, maxMemoryUsageInMB: 256 });
  const { width, height, data } = raw;
  let rgb = data;
  if (data.length === width * height * 4) {
    rgb = new Uint8Array(width * height * 3);
    for (let i = 0, j = 0; i < data.length; i += 4, j += 3) {
      rgb[j] = data[i];
      rgb[j + 1] = data[i + 1];
      rgb[j + 2] = data[i + 2];
    }
  }
  const imageTensor = tf.tensor3d(rgb, [height, width, 3], "int32");
  t0 = performance.now();
  const result = await detector.detect(imageTensor, 5, 0.05);
  const detectMs = performance.now() - t0;
  imageTensor.dispose();
  if (!Array.isArray(result)) throw new Error("offline test: detect() did not return a list");
  console.log(`detect ${width}x${height} in ${detectMs.toFixed(0)}ms -> ${result.length} raw detections (pipeline runs end-to-end on bundled weights)`);
  console.log("OFFLINE INIT TEST: PASS");
}

main().catch((e) => {
  console.error("OFFLINE INIT TEST: FAIL —", e.message);
  process.exit(1);
});
