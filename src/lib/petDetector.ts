/**
 * Pet detector — gives Pet Spotter Live its "homing focus box".
 *
 * Uses TensorFlow.js with the COCO-SSD object detector (the "lite" version,
 * small enough for phones). COCO knows 80 everyday objects — including the
 * two we care about: "cat" and "dog".
 *
 * How the pieces fit together on a phone:
 *
 * 1. `@tensorflow/tfjs-react-native` is imported first, inside a try block.
 *    It registers the GPU backend ("rn-webgl" via expo-gl) and patches the
 *    platform so tfjs works on React Native. If it ever fails, the CPU
 *    backend is registered explicitly as the fallback — everything below
 *    still works, just slower, and the camera marks the detector as "slow".
 *
 * 2. THE MODEL IS BUNDLED WITH THE APP. model.json is inlined by Metro and
 *    the five weight shards live in assets/models/ssd-mobilenetv2/ (loaded
 *    through expo-asset). Nothing is ever downloaded from the internet for
 *    detection: Pet Spotter Live works in airplane mode from the very first
 *    launch. A cache copy in the app's document folder keeps loads fast, and
 *    a network fetch remains only as a belt-and-braces fallback if the
 *    bundled assets could not be read on some device — it is timeout-guarded
 *    (8s) so being offline can never hang the load, and partial downloads
 *    are erased so the cache can never end up with a corrupt shard.
 *
 * 3. WEIGHT SHARDS ARE READ AS NATIVE BYTES. The `expo-file-system` File API
 *    returns a Uint8Array straight from the native side — there is no
 *    base64 round-trip and no JavaScript decode loop for the multi-megabyte
 *    weights, which used to freeze the UI thread for a visible moment at
 *    every launch. (Only the small JPEG detection frames still use a base64
 *    decode, where the payload is a few dozen kilobytes.)
 *
 * 4. THE WHOLE LOAD IS COOPERATIVE — AND THE ONE UNSPLITTABLE STEP IS
 *    MOVED OUT OF THE LAUNCH PATH. All JavaScript runs on one thread, so
 *    the load starts only after the thread has gone idle
 *    (requestIdleCallback), yields to the UI between every phase, and
 *    evaluates the multi-megabyte model.json lazily (a static import made
 *    the launch itself parse megabytes before the first frame). The GPU
 *    shader compilation (a ~2.5s one-time task that cannot be split)
 *    happens on the FIRST REAL detection inside the camera, where its
 *    cost hides behind the live native preview — there is no separate
 *    warm-up pass. DEV timings are logged as "[spotter] ..." for device
 *    diagnosis.
 *
 * 5. JPEG pixels are decoded with the pure-JS jpeg-js decoder (no native
 *    code needed inside Expo Go).
 *
 * 6. Every risky step is wrapped: if anything throws, loadPetDetector()
 *    resolves to null and the camera simply keeps its centered focus box.
 *    The app can never crash because of TensorFlow.
 */
/* eslint-disable @typescript-eslint/no-require-imports -- require() is how
   Metro registers bundled binary assets (.bin shards); there is no import
   syntax for them. */
import { File } from "expo-file-system";
import { Asset } from "expo-asset";
import * as FileSystem from "expo-file-system/legacy";

import type * as tfTypes from "@tensorflow/tfjs-core";

/** Bundled model definition — Metro inlines the JSON as its own module;
 *    it is dynamically imported inside the warm-up so the multi-megabyte
 *    evaluation never happens while the app is launching. */
let bundledModelJson: unknown = null;

/** Where the offline cache copy lives (survives restarts). */
const MODEL_DIR = `${FileSystem.documentDirectory ?? FileSystem.cacheDirectory ?? ""}spotter-model/`;

/** The five bundled weight shards, keyed by their manifest file names. */
const BUNDLED_SHARDS: Record<string, number> = {
  "group1-shard1of5.bin": require("../../assets/models/ssd-mobilenetv2/group1-shard1of5.bin"),
  "group1-shard2of5.bin": require("../../assets/models/ssd-mobilenetv2/group1-shard2of5.bin"),
  "group1-shard3of5.bin": require("../../assets/models/ssd-mobilenetv2/group1-shard3of5.bin"),
  "group1-shard4of5.bin": require("../../assets/models/ssd-mobilenetv2/group1-shard4of5.bin"),
  "group1-shard5of5.bin": require("../../assets/models/ssd-mobilenetv2/group1-shard5of5.bin"),
};

/** The published URL — kept ONLY as the last-resort fallback. */
const MODEL_URL =
  "https://storage.googleapis.com/tfjs-models/savedmodel/ssdlite_mobilenet_v2/model.json";

/** A detected pet, as fractions (0..1) of the photo size. */
export interface PetBox {
  x: number;
  y: number;
  width: number;
  height: number;
  label: "cat" | "dog";
  score: number;
}

export interface PetDetector {
  /**
   * Detects the most confident cat or dog in a JPEG (as Base64).
   * Returns null when no pet is visible.
   */
  detect(
    base64Jpeg: string,
    photoWidth: number,
    photoHeight: number
  ): Promise<PetBox | null>;
  /** True when only the slow CPU path is available (no GPU). */
  slow: boolean;
}

/** One load attempt for the whole app — the result is remembered, so the
    model initializes exactly once and is reused by every camera open. */
let detectorPromise: Promise<PetDetector | null> | null = null;

/** How many real detections have run — drives the DEV timing logs for the
 *    first few (cold) and every 25th (steady-state) detection. */
let detectCount = 0;

/** Short human-readable reason for the last failed load (for the camera UI). */
let spotterError = "";

export function getSpotterError(): string {
  return spotterError;
}

/** Kick off loading without awaiting — used to pre-warm at app startup. */
export function warmPetDetector(): void {
  loadPetDetector().catch(() => {});
}

export function loadPetDetector(): Promise<PetDetector | null> {
  if (!detectorPromise) {
    detectorPromise = loadDetector();
  }
  return detectorPromise;
}

/**
 * A tiny pause that hands the JS thread back to the UI: the frame callback
 * lets pending renders flush, and setImmediate resumes us right after them.
 * Sprinkled between the expensive warm-up phases this is what keeps tab
 * switching smooth while the detection model prepares itself.
 */
function yieldToUI(): Promise<void> {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => setImmediate(resolve));
  });
}

/**
 * The launch gate: resume as soon as the JS thread has gone idle — i.e. the
 * first render and the launch navigation have settled — so the model warm-up
 * never competes with them. requestIdleCallback is the RN-sanctioned way to
 * wait for idle (InteractionManager was removed from react-native core);
 * the timeout is only a safety net that guarantees progress if a device
 * never reports an idle frame.
 */
function whenThreadIsIdle(timeoutMs = 2000): Promise<void> {
  return new Promise<void>((resolve) => {
    const id = requestIdleCallback(() => resolve(), { timeout: timeoutMs });
    // Belt and braces: some devices report idle events sparsely.
    setTimeout(resolve, timeoutMs + 250);
    void id;
  });
}

async function loadDetector(): Promise<PetDetector | null> {
  // DEV-only phase timings: the next device run shows exactly which
  // phase eats the time (Metro console / adb logcat), so any remaining
  // stutter can be attributed to a single named step.
  const t0 = Date.now();
  const mark = (phase: string) => {
    if (__DEV__) console.log(`[spotter] ${phase} at +${Date.now() - t0}ms`);
  };

  try {
    // Never fight the launch itself: wait for the thread to go idle (the
    // first render and navigation have settled) before spending real time.
    await whenThreadIsIdle();
    await yieldToUI();
    mark("idle gate passed");

    // Registers the GPU backend. If this package or expo-gl fails on a
    // particular phone, we register the plain CPU backend below — slower
    // but alive. We import the platform module directly instead of the
    // package index: the index also re-exports bundle_resource_io, whose
    // require of react-native-fs (a native-only module that does not exist
    // in Expo Go) breaks the whole bundle. The platform module alone
    // registers the rn-webgl backend and the binary-capable fetch.
    try {
      await import("@tensorflow/tfjs-react-native/dist/platform_react_native.js");
    } catch (gpuError) {
      console.warn("Spotter GPU backend unavailable, using CPU:", gpuError);
      // The CPU kernels normally arrive with the platform module; make
      // sure they exist even when that import failed outright.
      try {
        await import("@tensorflow/tfjs-backend-cpu");
      } catch {
        // No backend at all — the tf calls below will reject and the
        // camera keeps its centered idle box.
      }
    }
    await yieldToUI();
    mark("backends registered");

    // Import exactly the pieces we need — core + converter. The old full
    // "@tensorflow/tfjs" entry point additionally parsed the layers, data
    // and gradients packages on the main thread for nothing: COCO-SSD
    // inference only ever touches core ops and the graph loader.
    const tf = await import("@tensorflow/tfjs-core");
    const tfconv = await import("@tensorflow/tfjs-converter");
    await yieldToUI();
    const jpeg = await import("jpeg-js");
    const { ObjectDetection } = await import("@tensorflow-models/coco-ssd");
    await yieldToUI();
    mark("libraries evaluated");

    await tf.ready(); // picks the fastest backend this phone offers
    const slow = tf.getBackend() === "cpu";
    await yieldToUI();
    mark(`tf.ready backend=${tf.getBackend()}`);

    // Deferred NOW (not at import time): evaluating the inlined model.json
    // is a multi-megabyte module load; doing that during launch used to
    // stall the first frames before the idle gate could even run.
    const jsonModule = await import(
      "../../assets/models/ssd-mobilenetv2/model.json"
    );
    bundledModelJson =
      (jsonModule as { default?: unknown }).default ?? jsonModule;
    await yieldToUI();
    mark("model.json evaluated");

    const detector = new ObjectDetection("lite_mobilenet_v2") as any;
    const model = await tfconv.loadGraphModel(MODEL_URL, {
      fetchFunc: rnFetch as any,
    });
    await yieldToUI();
    mark("loadGraphModel done");

    detector.model = model;

    return {
      slow,
      async detect(base64Jpeg, photoWidth, photoHeight) {
        // NOTE: there is NO separate zero-input warm-up pass. The very
        // first real detection below compiles the GPU shaders (a ~2.5s
        // one-time cost on the JS thread) — that IS the warm-up. A
        // dedicated zero-tensor run only duplicated a full inference on
        // top of it, delaying the first box without saving anything.
        const tD = Date.now();
        const n = ++detectCount;
        const image = decodeJpeg(tf, jpeg, base64Jpeg);
        try {
          const raw = (await detector.detect(image, 5, 0.45)) as {
            bbox: [number, number, number, number];
            class: string;
            score: number;
          }[];
          if (__DEV__ && (n <= 3 || n % 25 === 0)) {
            console.log(`[spotter] detect#${n} in ${Date.now() - tD}ms`);
          }
          const pets = raw.filter((d) => d.class === "cat" || d.class === "dog");
          if (pets.length === 0) return null;
          const best = pets.reduce((a, b) => (a.score >= b.score ? a : b));
          const [bx, by, bw, bh] = best.bbox;
          return {
            x: bx / photoWidth,
            y: by / photoHeight,
            width: bw / photoWidth,
            height: bh / photoHeight,
            label: best.class as "cat" | "dog",
            score: best.score,
          };
        } finally {
          image.dispose(); // always free the pixel memory
        }
      },
    };
  } catch (error) {
    spotterError = error instanceof Error ? error.message : String(error);
    console.warn("Pet detector unavailable:", error);
    return null;
  }
}

/**
 * Base64 JPEG → int32 tensor of RGB pixels (what COCO-SSD eats).
 * jpeg-js decodes to RGBA, so the alpha byte is stripped on the way in.
 */
function decodeJpeg(
  tf: typeof tfTypes,
  jpeg: typeof import("jpeg-js"),
  base64Jpeg: string
): tfTypes.Tensor3D {
  const bytes = base64ToBytes(base64Jpeg);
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
  return tf.tensor3d(rgb, [height, width, 3], "int32");
}

/**
 * A fetch() look-alike tfjs can use on a phone — fully offline-first:
 * 1. model.json  -> served straight from the bundled copy (zero I/O)
 * 2. weight shards -> read from the document-folder cache as native bytes;
 *    if missing, copied there once from the bundled assets, then read back
 * 3. only if both fail (e.g. assets unreadable) -> network download
 */
async function rnFetch(path: string): Promise<any> {
  if (path.endsWith(".json")) {
    return {
      ok: true,
      status: 200,
      json: async () => bundledModelJson,
    };
  }

  await FileSystem.makeDirectoryAsync(MODEL_DIR, { intermediates: true }).catch(
    () => {}
  );

  const fileName = path.split("/").pop() ?? "weights.bin";
  const cachedName = fileName.endsWith(".bin") ? fileName : `${fileName}.bin`;
  const target = `${MODEL_DIR}${cachedName}`;

  // 1. Fast path: the offline cache copy, read as native bytes.
  const cachedBytes = await readBytesIfThere(target);
  if (cachedBytes) return bytesResponse(cachedBytes);

  // 2. Offline path: copy the bundled asset into the cache, then read it.
  const bundled = BUNDLED_SHARDS[cachedName];
  if (bundled !== undefined) {
    try {
      const asset = Asset.fromModule(bundled);
      if (!asset.downloaded) await asset.downloadAsync();
      if (asset.localUri) {
        await FileSystem.copyAsync({ from: asset.localUri, to: target });
        const bytes = await readBytesIfThere(target);
        if (bytes) return bytesResponse(bytes);
      }
    } catch (assetError) {
      console.warn("Bundled shard unreadable, trying network:", assetError);
    }
  }

  // 3. Last resort: the network (never needed while the assets ship).
  //    Timeout-guarded: offline it fails fast instead of hanging, and a
  //    timed-out PARTIAL download is erased so a corrupt shard can never
  //    poison the cache and be served by the fast path on the next launch.
  try {
    await withTimeout(
      FileSystem.downloadAsync(
        `${MODEL_URL.replace("/model.json", "")}/${fileName}`,
        target
      ),
      8000,
      "network shard download"
    );
  } catch {
    await FileSystem.deleteAsync(target, { idempotent: true }).catch(() => {});
    throw new Error(`Could not read model shard ${cachedName} (offline?)`);
  }
  const bytes = await readBytesIfThere(target);
  if (bytes) return bytesResponse(bytes);

  throw new Error(`Could not read model shard ${cachedName}`);
}

/**
 * Read a cache file as raw bytes via the native File API; null when it does
 * not exist or is unreadable. No base64, no JavaScript decode loop — the
 * multi-megabyte weights never travel through a string on the JS thread.
 */
async function readBytesIfThere(path: string): Promise<Uint8Array | null> {
  try {
    const file = new File(path);
    if (!file.exists) return null;
    return await file.bytes();
  } catch {
    return null;
  }
}

/**
 * Reject if a promise has not settled within `ms` — airplane-mode proofing
 * (Step 7): "Wi-Fi on, no internet" makes downloads hang instead of failing,
 * and the model load must never hang the promise chain indefinitely.
 */
function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${what} timed out after ${ms}ms (offline?)`)),
      ms
    );
    p.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

/** Wrap raw bytes in the tiny Response-like object tfjs expects. */
function bytesResponse(bytes: Uint8Array): any {
  // tfjs reads the ArrayBuffer wholesale — make sure the view covers all of
  // it, so the weights can never silently misalign.
  const buffer =
    bytes.byteLength === bytes.buffer.byteLength
      ? bytes.buffer
      : bytes.slice().buffer;
  return {
    ok: true,
    status: 200,
    json: async () => ({}),
    arrayBuffer: async () => buffer,
  };
}

/** Standard Base64 → bytes (no Buffer needed — Hermes has no Buffer). */
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64ToBytes(base64: string): Uint8Array {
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
