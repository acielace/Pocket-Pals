/**
 * Pet Spotter Live — the live camera that finds cats and dogs.
 *
 * The ONLY camera surface in the app: the edge-to-edge view inside the
 * capture screen (src/app/add.tsx). The Collection tab holds no camera at
 * all — the camera mounts when you navigate here and unmounts when you
 * leave, so nothing runs in the background.
 *
 * What lives here:
 *  - camera permission handling (auto-request + clear fallback, asked when
 *    the capture screen opens — never at app startup)
 *  - the offline detection loop: tiny snapshots -> COCO-SSD -> box target
 *    (the model itself is pre-warmed at app startup by the root layout, so
 *    it is already loaded before this screen ever opens)
 *  - the homing focus box: parked at the exact center when idle, gliding
 *    onto the pet (with the percentage badge riding INSIDE the box, so
 *    both always share the same coordinates) and back to center when the
 *    pet leaves. Detection results only ever write TARGET coordinates; a
 *    frame callback then eases the box toward them every animation frame,
 *    so the box follows the animal continuously instead of jumping once
 *    per detection cycle
 *  - tap-to-focus ring
 *  - zoom: a NATIVE pinch gesture from react-native-gesture-handler
 *    (two fingers, 0..1 of the hardware range, clamped by the camera
 *    itself) with a transient readout chip. The gesture math runs on the
 *    UI thread as a worklet — it keeps streaming even when the JS thread
 *    is busy — and the JS side only receives the throttled result that is
 *    sent down to the CameraView's zoom prop
 */
/* eslint-disable react-hooks/immutability -- Reanimated shared values are
   mutated through `.value = ...` by design (the official Reanimated API);
   the React Hooks purity rule cannot model that and flags every write. */
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import {
  AppState,
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from "react-native";
import { useFocusEffect } from "expo-router";
import { CameraView, useCameraPermissions } from "expo-camera";
import { manipulateAsync } from "expo-image-manipulator";
import * as FileSystem from "expo-file-system/legacy";
import Animated, {
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  getSpotterError,
  loadPetDetector,
  type PetBox,
  type PetDetector,
} from "@/lib/petDetector";
import { colors } from "@/theme";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type ModelStatus = "loading" | "ready" | "slow" | "unavailable";

interface PetSpotterLiveProps {
  /** Pause the detection loop (e.g. while the confirm sheet is open). */
  suspended?: boolean;
  /** Camera ref the parent can use for the shutter. */
  cameraRef?: React.RefObject<CameraView | null>;
}

/** Idle focus box: a square parked at the center of the preview. */
const IDLE_SIZE = 120;
/** Tap-to-focus ring size (px). */
const RING = 74;

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(Math.max(v, lo), Math.max(lo, hi));

/** Short, friendly reason for the spotter being offline. */
function shortSpotterReason(): string {
  const error = getSpotterError();
  if (/network|fetch|request/i.test(error)) return "could not load the model";
  if (/dtype|tensor|execute|model/i.test(error)) return "could not start the model";
  return "could not start";
}

export default function PetSpotterLive({
  suspended = false,
  cameraRef,
}: PetSpotterLiveProps) {
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();

  // Screen focus: when the capture screen is covered (user went home) we
  // unmount the CameraView so the hardware camera is fully released.
  const [focused, setFocused] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, [])
  );

  const internalCameraRef = useRef<CameraView | null>(null);
  const camRef = cameraRef ?? internalCameraRef;
  const containerRef = useRef<ComponentRef<typeof View> | null>(null);

  const [modelStatus, setModelStatus] = useState<ModelStatus>("loading");
  const [labelText, setLabelText] = useState("");
  const [zoom, setZoom] = useState(0);
  const [viewSize, setViewSize] = useState({ w: 0, h: 0 });

  // Refs the background loop reads — never stale, no re-renders.
  const detectorRef = useRef<PetDetector | null>(null);
  const aliveRef = useRef(false);
  const busyRef = useRef(false);
  const suspendedRef = useRef(suspended);
  const lastSeenRef = useRef(0);
  const zoomRef = useRef(0);
  const placedRef = useRef(false);
  const autoAskedRef = useRef(false);
  const dragRef = useRef({ init: false, sx: 0, sy: 0, much: false, two: false });
  const viewSizeRef = useRef({ w: 0, h: 0 });
  const appStateRef = useRef("active");

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      appStateRef.current = state;
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    suspendedRef.current = suspended;
  }, [suspended]);

  // Ask for camera permission as soon as this screen appears. This runs
  // when the user opens the capture screen — never at app startup, because
  // this component does not exist anywhere else in the app.
  useEffect(() => {
    if (!permission || permission.granted || autoAskedRef.current) return;
    if (!permission.canAskAgain) return;
    autoAskedRef.current = true;
    requestPermission().catch(() => {});
  }, [permission, requestPermission]);

  // ---- The homing focus box ---------------------------------------------
  // Position + size are shared values animated on the UI thread; the
  // percentage badge is rendered INSIDE the box, so both always share the
  // exact same coordinates (one source of truth, zero drift).
  const boxX = useSharedValue(0);
  const boxY = useSharedValue(0);
  const boxW = useSharedValue(IDLE_SIZE);
  const boxH = useSharedValue(IDLE_SIZE);
  const boxOpacity = useSharedValue(0);
  const labelOpacity = useSharedValue(0);

  // Detection results write these TARGETS (view coordinates); the frame
  // callback below glides the rendered box toward them every frame, so a
  // new detection never teleports the box and the box keeps moving toward
  // the latest known position between detection cycles.
  const targetX = useSharedValue(0);
  const targetY = useSharedValue(0);
  const targetW = useSharedValue(IDLE_SIZE);
  const targetH = useSharedValue(IDLE_SIZE);

  // ---- Continuous tracking (runs on the UI thread) -----------------------
  // Every animation frame the box eases a little toward its target — an
  // exponential approach (time-based, frame-rate independent). The result
  // is Google-Camera-style pursuit: the box follows the pet as it moves,
  // size changes glide along, jitter from noisy detections is filtered,
  // and returning to the idle center is a smooth glide too. The worklet
  // bails out early once converged, so idle frames cost nothing.
  useFrameCallback((frameInfo) => {
    const dt = Math.min(frameInfo.timeSincePreviousFrame ?? 16.7, 50) / 1000;
    const kPos = 1 - Math.exp(-dt * 13);
    const kSize = 1 - Math.exp(-dt * 11);
    const dx = targetX.value - boxX.value;
    const dy = targetY.value - boxY.value;
    const dw = targetW.value - boxW.value;
    const dh = targetH.value - boxH.value;
    if (
      dx * dx + dy * dy < 0.25 &&
      dw * dw + dh * dh < 0.25
    ) {
      return; // already at the target — skip the frame
    }
    boxX.value += dx * kPos;
    boxY.value += dy * kPos;
    boxW.value += dw * kSize;
    boxH.value += dh * kSize;
  });

  const boxStyle = useAnimatedStyle(() => ({
    left: boxX.value,
    top: boxY.value,
    width: boxW.value,
    height: boxH.value,
    opacity: boxOpacity.value,
  }));

  const labelStyle = useAnimatedStyle(() => ({
    opacity: labelOpacity.value,
  }));

  // ---- Tap-to-focus ring --------------------------------------------------
  // Verified against the SDK 58 source: expo-camera has no point-of-interest
  // focus API (its Android focus metering is hardcoded to a fixed corner
  // point), so a tap shows a camera-style focus ring where you touched while
  // the lens keeps running its continuous autofocus. The ring is driven by
  // raw responder events so it works on EVERY tap.
  const tapX = useSharedValue(0);
  const tapY = useSharedValue(0);
  const ringOpacity = useSharedValue(0);
  const ringScale = useSharedValue(1);

  const ringStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: tapX.value - RING / 2 },
      { translateY: tapY.value - RING / 2 },
      { scale: ringScale.value },
    ],
    opacity: ringOpacity.value,
  }));

  // ---- Zoom ---------------------------------------------------------------
  // expo-camera maps the zoom prop (0..1) onto the hardware zoom range and
  // clamps it there, so the hardware minimum/maximum is always respected.
  // Verified against the SDK 58 source: CameraView ships NO native pinch
  // gesture of its own, and the JS responder system does not reliably
  // deliver multi-touch moves (facebook/react-native#22680) — which is why
  // the old responder-based pinch never zoomed on device. The pinch below
  // is therefore react-native-gesture-handler's NATIVE pinch recognizer:
  // the two-finger tracking runs on the UI thread as a worklet (it keeps
  // streaming even while the JS thread is busy), and only the throttled
  // result crosses back to JS to feed the CameraView's zoom prop, which
  // applies it to the actual capture session. zoomSV is the UI-thread
  // source of truth; the zoom state mirrors it for the prop.
  const zoomSV = useSharedValue(0);
  const pinchBaseSV = useSharedValue(0);
  /** True while the native pinch gesture is actually zooming (UI thread). */
  const pinchActiveSV = useSharedValue(false);
  const zoomChipOpacity = useSharedValue(0);

  const zoomChipStyle = useAnimatedStyle(() => ({
    opacity: zoomChipOpacity.value,
  }));

  /** Apply a zoom change (throttled) and flash the readout chip. */
  const applyZoom = (value: number) => {
    if (Math.abs(value - zoomRef.current) < 0.01) return;
    zoomRef.current = value;
    setZoom(value);
    zoomChipOpacity.value = 1;
    zoomChipOpacity.value = withDelay(1300, withTiming(0, { duration: 220 }));
  };

  const pinchGesture = useMemo(
    () =>
      Gesture.Pinch()
        .onStart(() => {
          // Remember the zoom this gesture started from. e.scale is the
          // finger spread relative to the first two-finger frame (starts
          // at 1 every gesture).
          pinchBaseSV.value = zoomSV.value;
          pinchActiveSV.value = true;
        })
        .onUpdate((event) => {
          // Additive in the spread: zoom = start + (scale - 1) * gain.
          // The old multiplicative map (start * scale) could never leave 0
          // when the session had not zoomed yet — one of the reasons the
          // pinch was dead. A gain of 0.5 means doubling the finger spread
          // covers half the hardware range; every update is clamped so the
          // hardware minimum/maximum is always respected.
          const next = pinchBaseSV.value + (event.scale - 1) * 0.5;
          zoomSV.value = next < 0 ? 0 : next > 1 ? 1 : next;
        })
        .onFinalize(() => {
          pinchActiveSV.value = false;
        }),
    [zoomSV, pinchBaseSV, pinchActiveSV]
  );

  // UI thread -> JS: only meaningful zoom steps cross the bridge and re-render.
  useAnimatedReaction(
    () => zoomSV.value,
    (value, previous) => {
      if (previous !== null && Math.abs(value - previous) < 0.005) return;
      runOnJS(applyZoom)(value);
    },
    [applyZoom]
  );

  // ---- Focus box placement ------------------------------------------------
  /** Park the box at the exact center of the camera preview. */
  const placeAtCenter = (animated: boolean) => {
    const { w, h } = viewSizeRef.current;
    if (!w || !h) return;
    const x = (w - IDLE_SIZE) / 2;
    const y = (h - IDLE_SIZE) / 2;
    targetX.value = x;
    targetY.value = y;
    targetW.value = IDLE_SIZE;
    targetH.value = IDLE_SIZE;
    if (!animated || !placedRef.current) {
      // First placement of the session: appear in place, no glide.
      boxX.value = x;
      boxY.value = y;
      boxW.value = IDLE_SIZE;
      boxH.value = IDLE_SIZE;
    }
    placedRef.current = true;
  };

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    viewSizeRef.current = { w: width, h: height };
    setViewSize((prev) =>
      prev.w === width && prev.h === height ? prev : { w: width, h: height }
    );
  };

  // Camera up for the first time (or back after leaving the screen): show
  // the box parked at the center.
  const cameraUp = Boolean(permission?.granted) && focused;
  useEffect(() => {
    if (!cameraUp || !viewSize.w || !viewSize.h) return;
    placedRef.current = false; // first placement of this session: no glide
    placeAtCenter(false);
    boxOpacity.value = withTiming(1, { duration: 300 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraUp, viewSize.w, viewSize.h]);

  /** Aim the box at a pet's bounding box (photo coords → view coords). */
  const lockOn = (pet: PetBox, photoW: number, photoH: number) => {
    const { w, h } = viewSizeRef.current;
    if (!w || !h) return;
    // The preview fills the view ("cover"), so the photo is cropped: scale
    // the photo up until both dimensions cover the view. Zoom is applied
    // natively by the camera BEFORE capture, so this mapping stays valid
    // at any zoom level.
    const scale = Math.max(w / photoW, h / photoH);
    const shownW = photoW * scale;
    const shownH = photoH * scale;
    const offsetX = (w - shownW) / 2;
    const offsetY = (h - shownH) / 2;

    const x = offsetX + pet.x * shownW;
    const y = offsetY + pet.y * shownH;
    const bw = pet.width * shownW;
    const bh = pet.height * shownH;

    const pad = 10; // grow the box slightly so brackets sit outside the pet
    const yMin = 12; // keep the badge visible
    // Only the TARGETS move here — the frame callback carries the rendered
    // box there smoothly, even while this detection cycle is still running.
    targetX.value = clamp(x - pad, 4, Math.max(4, w - 64));
    targetY.value = clamp(y - pad, yMin, Math.max(yMin, h - 64));
    targetW.value = clamp(bw + pad * 2, 64, Math.max(64, w - 8));
    targetH.value = clamp(bh + pad * 2, 64, Math.max(64, h - 8));
    setLabelText(
      `${pet.label === "cat" ? "Cat" : "Dog"} · ${Math.round(pet.score * 100)}%`
    );
    labelOpacity.value = withTiming(1, { duration: 150 });
  };

  /** No pet in view: glide home to the center and clear the percentage. */
  const driftHome = () => {
    placeAtCenter(true);
    setLabelText("");
    labelOpacity.value = withTiming(0, { duration: 200 });
  };

  // ---- Tap (one responder layer over the preview) -------------------------
  // Tap-to-focus stays on the JS responder layer because single-finger
  // delivery works everywhere; the two-finger pinch now lives in the native
  // gesture above. A touch session that ever saw two fingers (or an active
  // native pinch) never drops a focus ring.
  const handleTapFocus = (event: GestureResponderEvent) => {
    const { w, h } = viewSizeRef.current;
    if (!w || !h) return;
    const half = RING / 2 + 8;
    const topLimit = insets.top + 64 + half;
    const bottomLimit = h - insets.bottom - 240;
    // pageX/pageY are root-view coordinates; measure the container's window
    // position on every tap so local coordinates stay exact even when the
    // screen re-renders.
    const view = containerRef.current;
    if (!view) return;
    view.measureInWindow((winX, winY) => {
      const px = event.nativeEvent.pageX - winX;
      const py = event.nativeEvent.pageY - winY;
      if (!Number.isFinite(px) || !Number.isFinite(py)) return;
      const x = clamp(px, half, Math.max(half, w - half));
      const y = clamp(py, topLimit, Math.max(topLimit, bottomLimit));
      // Re-aim on every tap: assigning the shared values directly cancels
      // the previous ring animation, so the ring jumps to the new spot and
      // replays its pulse from the start.
      tapX.value = x;
      tapY.value = y;
      ringScale.value = 1.35;
      ringScale.value = withSpring(1, { damping: 15, stiffness: 240 });
      ringOpacity.value = 1;
      ringOpacity.value = withDelay(650, withTiming(0, { duration: 180 }));
    });
  };

  const handleResponderMove = (event: GestureResponderEvent) => {
    const touches = event.nativeEvent.touches;
    if (touches.length >= 2) {
      // The native pinch owns the zoom; here we only remember that this
      // touch session was multi-finger so its release can't read as a tap.
      dragRef.current.two = true;
      return;
    }
    // Single finger: remember whether this is a real drag (swipe attempt)
    // so a flick does not drop a focus ring when it ends.
    const drag = dragRef.current;
    const px = event.nativeEvent.pageX;
    const py = event.nativeEvent.pageY;
    if (!drag.init) {
      drag.init = true;
      drag.sx = px;
      drag.sy = py;
    } else if (Math.hypot(px - drag.sx, py - drag.sy) > 12) {
      drag.much = true;
    }
  };

  const handleResponderRelease = (event: GestureResponderEvent) => {
    const wasPinch = pinchActiveSV.value || dragRef.current.two;
    const wasDrag = dragRef.current.much;
    dragRef.current = { init: false, sx: 0, sy: 0, much: false, two: false };
    // A pinch or a swipe never triggers tap-to-focus.
    if (!wasPinch && !wasDrag) handleTapFocus(event);
  };

  /** Lost the responder mid-gesture (system took it): clean up, no tap. */
  const handleResponderTerminate = () => {
    dragRef.current = { init: false, sx: 0, sy: 0, much: false, two: false };
  };

  // ---- Detector loading + the detection loop ------------------------------
  useEffect(() => {
    if (!cameraUp) return;
    aliveRef.current = true;

    (async () => {
      // loadPetDetector() is an app-wide singleton: the root layout
      // pre-warms the MODEL at startup (idle-gated, yielding — no
      // inference), so this resolves immediately unless that load is
      // still running on a very first launch. There is no separate
      // warm-up pass: the FIRST detection compiles the GPU shaders
      // (one-time, ~2.5s) while the live preview keeps playing.
      const detector = await loadPetDetector();
      if (!aliveRef.current) return;
      detectorRef.current = detector;
      setModelStatus(
        detector ? (detector.slow ? "slow" : "ready") : "unavailable"
      );

      // The live loop only runs when the GPU backend is up — it snaps a
      // tiny photo, runs the detector and steers the homing box. There is
      // no fixed sleep between cycles: each cycle starts as soon as the
      // previous one finishes, which is what keeps tracking responsive.
      // On the CPU path this would freeze the app, so the spotter only
      // checks each captured photo there instead.
      while (aliveRef.current && detector && !detector.slow) {
        const camera = camRef.current;
        if (appStateRef.current !== "active") {
          // App in the background: the preview is paused by the system, so
          // stand down instead of firing failed captures in a loop.
          await wait(500);
          continue;
        }
        if (!camera || suspendedRef.current) {
          await wait(180);
          continue;
        }
        if (busyRef.current) {
          await wait(70);
          continue;
        }
        busyRef.current = true;
        let shotUri: string | undefined;
        let smallUri: string | undefined;
        try {
          // Detection frames are always silent — the sound toggle only
          // controls the real shutter.
          const photo = await camera.takePictureAsync({
            quality: 0.35,
            base64: false,
            exif: false,
            shutterSound: false,
          });
          shotUri = photo?.uri;
          if (!shotUri || !aliveRef.current) continue;
          // Shrink before decoding: a full-size photo would take seconds
          // to decode in JavaScript, a 320px one takes milliseconds.
          const small = await manipulateAsync(
            shotUri,
            [{ resize: { width: 320 } }],
            { base64: true, compress: 0.45 }
          );
          smallUri = small.uri;
          if (!small.base64 || !aliveRef.current) continue;
          const pet = await detector.detect(
            small.base64,
            small.width,
            small.height
          );
          if (!aliveRef.current) continue;
          if (pet) {
            lastSeenRef.current = Date.now();
            lockOn(pet, photo.width, photo.height);
          } else if (Date.now() - lastSeenRef.current > 1400) {
            // Pet left the frame: glide home instead of teleporting, but
            // only after a short hold so quick misses don't flicker.
            driftHome();
          }
        } catch {
          // Camera busy or a detector hiccup — back off briefly, try again.
          await wait(400);
        } finally {
          removeTemp(shotUri);
          removeTemp(smallUri);
          busyRef.current = false;
        }
        if (!aliveRef.current) break;
        await wait(60); // small breathing gap keeps the preview silky
      }
    })();

    return () => {
      aliveRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraUp]);

  /** Delete a cache file left behind by a detection frame. */
  const removeTemp = (uri?: string) => {
    if (!uri) return;
    FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
  };

  // ---- Views --------------------------------------------------------------
  const statusChipText =
    modelStatus === "loading"
      ? "Pet spotter waking up…"
      : modelStatus === "ready"
        ? "Pet spotter live"
        : modelStatus === "slow"
          ? "Pet spotter (power-saving)"
          : `Spotter offline — ${shortSpotterReason()}`;

  const chip = (
    <View
      style={[
        styles.statusChip,
        modelStatus === "ready" && { backgroundColor: "rgba(79,163,165,0.85)" },
        modelStatus === "unavailable" && {
          backgroundColor: "rgba(217,111,36,0.85)",
        },
      ]}
    >
      <Text style={styles.statusChipText} numberOfLines={1}>
        {statusChipText}
      </Text>
    </View>
  );

  const zoomPercent = Math.round(zoom * 100);

  // Fallbacks: waking up / permission card.
  if (!permission) {
    return (
      <View style={[styles.full, styles.fallbackWrap]} onLayout={onLayout}>
        <Text style={styles.wakingText}>Waking the camera…</Text>
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={[styles.full, styles.fallbackWrap]} onLayout={onLayout}>
        <View style={styles.permissionCard}>
          <Text style={styles.permissionTitle}>Camera access needed</Text>
          <Text style={styles.permissionBody}>
            {permission.canAskAgain
              ? "Pocket Pals photographs real cats and dogs. Allow the camera to collect your first pal — no gallery uploads, ever."
              : "Camera access was declined. Re-enable it in your phone's Settings to bring Pet Spotter Live back."}
          </Text>
          <Pressable
            style={styles.permissionButton}
            onPress={() => requestPermission().catch(() => {})}
          >
            <Text style={styles.permissionButtonText}>
              {permission.canAskAgain ? "Allow camera" : "Open Settings & try again"}
            </Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View
      ref={containerRef}
      style={styles.full}
      onLayout={onLayout}
    >
      {/* Tap anywhere on the preview to focus; pinch with two fingers to
          zoom. The native pinch detector wraps the plain responder view:
          two-finger gestures are tracked natively (UI thread) and the
          single-finger taps keep using the responder, whose release event
          fires for EVERY touch with accurate page coordinates. */}
      <GestureDetector gesture={pinchGesture}>
        <View
          style={StyleSheet.absoluteFill}
          onStartShouldSetResponder={() => true}
          onResponderMove={handleResponderMove}
          onResponderRelease={handleResponderRelease}
          onResponderTerminate={handleResponderTerminate}
        >
          {focused && (
            <CameraView
              ref={camRef}
              style={StyleSheet.absoluteFill}
              facing="back"
              animateShutter={false}
              zoom={zoom}
            />
          )}
        </View>
      </GestureDetector>

      {/* The homing focus box + its riding percentage badge */}
      <Animated.View pointerEvents="none" style={[styles.focusBox, boxStyle]}>
        <View style={styles.cornerTL} />
        <View style={styles.cornerTR} />
        <View style={styles.cornerBL} />
        <View style={styles.cornerBR} />
        <Animated.View style={[styles.boxLabel, labelStyle]}>
          <Text style={styles.boxLabelText}>{labelText}</Text>
        </Animated.View>
      </Animated.View>

      {/* The tap-to-focus ring */}
      <Animated.View pointerEvents="none" style={[styles.tapRing, ringStyle]}>
        <View style={styles.cornerTL} />
        <View style={styles.cornerTR} />
        <View style={styles.cornerBL} />
        <View style={styles.cornerBR} />
      </Animated.View>

      {/* Transient zoom readout: flashes while pinching, then fades out. */}
      <Animated.View
        pointerEvents="none"
        style={[styles.zoomChip, { left: 20, bottom: insets.bottom + 24 }, zoomChipStyle]}
      >
        <Text style={styles.zoomChipText}>Zoom {zoomPercent}%</Text>
      </Animated.View>

      {/* Status chip between the screen's own top buttons */}
      <View
        style={[styles.fullChipWrap, { top: insets.top + 10 }]}
        pointerEvents="box-none"
      >
        {chip}
      </View>

      {/* Hint line above the shutter */}
      <Text
        style={[styles.hintText, { bottom: insets.bottom + 212 }]}
        pointerEvents="none"
      >
        {modelStatus === "ready"
          ? labelText
            ? "Locked on! Shutter works anytime"
            : "Point at a cat or dog — the box will find them"
          : modelStatus === "slow"
            ? "Spotter checks each photo you take"
            : modelStatus === "unavailable"
              ? `Shutter works anytime — spotter ${shortSpotterReason()}`
              : "Shutter works anytime"}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  full: {
    flex: 1,
    backgroundColor: "#12100D",
  },
  fallbackWrap: {
    alignItems: "center",
    justifyContent: "center",
  },
  wakingText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 14,
    fontWeight: "700",
  },
  permissionCard: {
    marginHorizontal: 24,
    backgroundColor: colors.card,
    borderRadius: 24,
    padding: 24,
  },
  permissionTitle: {
    fontSize: 20,
    fontWeight: "800",
    color: colors.foreground,
  },
  permissionBody: {
    marginTop: 10,
    fontSize: 14,
    fontWeight: "600",
    lineHeight: 21,
    color: colors.muted,
  },
  permissionButton: {
    marginTop: 18,
    backgroundColor: colors.accent,
    borderRadius: 999,
    paddingVertical: 14,
    alignItems: "center",
  },
  permissionButtonText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "800",
  },
  statusChip: {
    backgroundColor: "rgba(18,16,13,0.55)",
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
    alignSelf: "flex-start",
    maxWidth: "100%",
  },
  statusChipText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "700",
  },
  fullChipWrap: {
    position: "absolute",
    left: 82,
    right: 82,
    alignItems: "center",
  },
  focusBox: {
    position: "absolute",
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.25)",
  },
  tapRing: {
    position: "absolute",
    left: 0,
    top: 0,
    width: 74,
    height: 74,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.35)",
  },
  cornerTL: {
    position: "absolute",
    top: -2,
    left: -2,
    width: 24,
    height: 24,
    borderTopWidth: 3.5,
    borderLeftWidth: 3.5,
    borderTopLeftRadius: 6,
    borderColor: "#FFFFFF",
  },
  cornerTR: {
    position: "absolute",
    top: -2,
    right: -2,
    width: 24,
    height: 24,
    borderTopWidth: 3.5,
    borderRightWidth: 3.5,
    borderTopRightRadius: 6,
    borderColor: "#FFFFFF",
  },
  cornerBL: {
    position: "absolute",
    bottom: -2,
    left: -2,
    width: 24,
    height: 24,
    borderBottomWidth: 3.5,
    borderLeftWidth: 3.5,
    borderBottomLeftRadius: 6,
    borderColor: "#FFFFFF",
  },
  cornerBR: {
    position: "absolute",
    bottom: -2,
    right: -2,
    width: 24,
    height: 24,
    borderBottomWidth: 3.5,
    borderRightWidth: 3.5,
    borderBottomRightRadius: 6,
    borderColor: "#FFFFFF",
  },
  boxLabel: {
    position: "absolute",
    top: -36,
    alignSelf: "center",
    backgroundColor: colors.foreground,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  boxLabelText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "800",
  },
  zoomChip: {
    position: "absolute",
    backgroundColor: "rgba(18,16,13,0.55)",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  zoomChipText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "800",
  },
  hintText: {
    position: "absolute",
    left: 0,
    right: 0,
    color: "rgba(255,255,255,0.85)",
    fontSize: 13,
    fontWeight: "700",
    textAlign: "center",
    paddingHorizontal: 40,
  },
});
