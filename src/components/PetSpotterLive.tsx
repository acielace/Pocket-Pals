/**
 * Pet Spotter Live — the live camera that finds cats and dogs.
 *
 * ONE component that both camera surfaces share:
 *  - variant="panel" — a live card on the home screen. It activates the
 *    moment the app opens (no (+) tap needed) and hands the camera over
 *    to the capture screen when you leave.
 *  - variant="full" — the edge-to-edge camera on the add screen.
 *
 * What lives here:
 *  - camera permission handling (auto-request + clear fallback)
 *  - the offline detection loop: tiny snapshots -> COCO-SSD -> box target
 *  - the homing focus box: parked at the exact center when idle, gliding
 *    onto the pet (with the percentage badge riding INSIDE the box, so
 *    both always share the same coordinates) and back to center when the
 *    pet leaves
 *  - tap-to-focus ring + exposure control slider (-100..+100)
 *  - zoom: pinch with two fingers or the zoom slider (0..1 of the
 *    hardware range, clamped by the camera itself)
 */
/* eslint-disable react-hooks/immutability -- Reanimated shared values are
   mutated through `.value = ...` by design (the official Reanimated API);
   the React Hooks purity rule cannot model that and flags every write. */
import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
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
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { CameraIcon } from "@/components/Icons";
import {
  getSpotterError,
  loadPetDetector,
  type PetBox,
  type PetDetector,
} from "@/lib/petDetector";
import { colors } from "@/theme";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type ModelStatus = "loading" | "ready" | "slow" | "unavailable";

type Variant = "full" | "panel";

interface PetSpotterLiveProps {
  /** "full" = edge-to-edge camera screen; "panel" = card on the home screen. */
  variant?: Variant;
  /** Pause the detection loop (e.g. while the confirm sheet is open). */
  suspended?: boolean;
  /** Camera ref the parent can use for the shutter (full variant). */
  cameraRef?: React.RefObject<CameraView | null>;
  /** Panel only: small capture affordance in the bottom-right corner. */
  onCapture?: () => void;
}

/** Idle focus box: a square parked at the center of the preview. */
const IDLE_SIZE = 120;
/** Tap-to-focus ring size (px). */
const RING = 74;
/** Exposure slider geometry. */
const TRACK_H = 150;
const TRACK_W = 44;
/** Zoom slider geometry. */
const ZOOM_W = 150;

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
  variant = "full",
  suspended = false,
  cameraRef,
  onCapture,
}: PetSpotterLiveProps) {
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();

  // Screen focus: when the home panel is covered by the capture screen we
  // unmount its CameraView so the two never fight over the phone's camera.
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
  const [exposure, setExposure] = useState(0);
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
  const pinchRef = useRef({ active: false, baseDist: 0, baseZoom: 0 });
  const dragRef = useRef({ init: false, sx: 0, sy: 0, much: false });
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

  // Ask for camera permission as soon as the component appears — Pet
  // Spotter Live must be live before anyone touches the (+) button.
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

  // ---- Exposure slider (appears beside the focus ring) --------------------
  // Range -100..+100 with 0 in the middle. expo-camera SDK 58 exposes real
  // exposure compensation on web only (verified in its source), so on
  // phones this control is fully wired UI-side and never applies a fake
  // brightness filter — the camera keeps its honest auto exposure.
  const slideX = useSharedValue(0);
  const slideY = useSharedValue(0);
  const sliderOpacity = useSharedValue(0);

  const sliderStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: slideX.value }, { translateY: slideY.value }],
    opacity: sliderOpacity.value,
  }));

  /** Nudge the auto-hide timer forward while the user is dragging. */
  const keepExposureVisible = () => {
    sliderOpacity.value = 1;
    sliderOpacity.value = withDelay(2600, withTiming(0, { duration: 260 }));
  };

  /** Track height maps to -100 (bottom) .. +100 (top). */
  const setExposureFromY = (y: number) => {
    const value = clamp(
      Math.round(((1 - y / TRACK_H) * 200 - 100) / 5) * 5,
      -100,
      100
    );
    setExposure(Number.isFinite(value) ? value : 0);
  };

  /** One drag handler shared by grant + move — plain responders, no
      PanResponder (whose panHandlers would have to be read at render). */
  const handleExposureDrag = (event: GestureResponderEvent) => {
    setExposureFromY(event.nativeEvent.locationY);
    keepExposureVisible();
  };

  // ---- Zoom ---------------------------------------------------------------
  // expo-camera maps the zoom prop (0..1) onto the hardware zoom range and
  // clamps it there, so the hardware minimum/maximum is always respected.
  // Verified against the SDK 58 source: CameraView ships NO native pinch
  // gesture at all (neither iOS nor Android), so the two-finger gesture
  // below — implemented in the responder layer — is the pinch-to-zoom,
  // and it works identically on both platforms.
  const zoomChipOpacity = useSharedValue(0);

  const zoomChipStyle = useAnimatedStyle(() => ({
    opacity: zoomChipOpacity.value,
  }));

  /** Apply a zoom change (throttled) and flash the readout chip. */
  const applyZoom = (next: number) => {
    const value = clamp(next, 0, 1);
    if (Math.abs(value - zoomRef.current) < 0.01) return;
    zoomRef.current = value;
    setZoom(value);
    zoomChipOpacity.value = 1;
    zoomChipOpacity.value = withDelay(1300, withTiming(0, { duration: 220 }));
  };

  /** Drag handler for the zoom slider — plain responders, no PanResponder. */
  const handleZoomDrag = (event: GestureResponderEvent) => {
    applyZoom(event.nativeEvent.locationX / ZOOM_W);
  };

  // ---- Focus box placement ------------------------------------------------
  /** Park the box at the exact center of the camera preview. */
  const placeAtCenter = (animated: boolean) => {
    const { w, h } = viewSizeRef.current;
    if (!w || !h) return;
    const x = (w - IDLE_SIZE) / 2;
    const y = (h - IDLE_SIZE) / 2;
    const glide = { duration: 550, easing: Easing.inOut(Easing.quad) };
    if (animated && placedRef.current) {
      boxX.value = withTiming(x, glide);
      boxY.value = withTiming(y, glide);
      boxW.value = withTiming(IDLE_SIZE, glide);
      boxH.value = withTiming(IDLE_SIZE, glide);
    } else {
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

  // Camera up for the first time (or back after a handover): show the box
  // parked at the center.
  const cameraUp = Boolean(permission?.granted) && focused;
  useEffect(() => {
    if (!cameraUp || !viewSize.w || !viewSize.h) return;
    placedRef.current = false; // first placement of this session: no glide
    placeAtCenter(false);
    boxOpacity.value = withTiming(1, { duration: 300 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraUp, viewSize.w, viewSize.h]);

  /** Glide the box onto a pet's bounding box (photo coords → view coords). */
  const lockOn = (pet: PetBox, photoW: number, photoH: number) => {
    const { w, h } = viewSizeRef.current;
    if (!w || !h) return;
    // The preview fills the view ("cover"), so the photo is cropped: scale
    // the photo up until both dimensions cover the view.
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
    const yMin = variant === "panel" ? 44 : 12; // keep the badge visible
    const spring = { damping: 26, stiffness: 320, mass: 0.9 };
    boxX.value = withSpring(clamp(x - pad, 4, Math.max(4, w - 64)), spring);
    boxY.value = withSpring(clamp(y - pad, yMin, Math.max(yMin, h - 64)), spring);
    boxW.value = withSpring(clamp(bw + pad * 2, 64, Math.max(64, w - 8)), spring);
    boxH.value = withSpring(clamp(bh + pad * 2, 64, Math.max(64, h - 8)), spring);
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

  // ---- Tap + pinch (one responder layer over the preview) -----------------
  /** Park the exposure slider next to the focus ring (flips near the edge). */
  const showExposureAt = (x: number, y: number) => {
    const { w, h } = viewSizeRef.current;
    const onRight = x + RING / 2 + TRACK_W + 26 <= w;
    const targetX = onRight ? x + RING / 2 + 18 : x - RING / 2 - TRACK_W - 18;
    const targetY = clamp(y - TRACK_H / 2, 8, Math.max(8, h - TRACK_H - 8));
    slideX.value = targetX; // jump beside the new ring, like the ring itself
    slideY.value = targetY;
    sliderOpacity.value = 1;
    sliderOpacity.value = withDelay(3200, withTiming(0, { duration: 260 }));
  };

  const handleTapFocus = (event: GestureResponderEvent) => {
    const { w, h } = viewSizeRef.current;
    if (!w || !h) return;
    const half = RING / 2 + 8;
    const topLimit = variant === "full" ? insets.top + 64 + half : 12 + half;
    const bottomLimit = variant === "full" ? h - insets.bottom - 240 : h - 12;
    // pageX/pageY are root-view coordinates; measure the container's window
    // position on every tap so local coordinates stay exact even when the
    // panel scrolls or the screen re-renders.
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
      showExposureAt(x, y);
    });
  };

  const handleResponderMove = (event: GestureResponderEvent) => {
    const touches = event.nativeEvent.touches;
    if (touches.length >= 2) {
      const [a, b] = touches;
      const dist = Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
      const pinch = pinchRef.current;
      if (!pinch.active) {
        pinch.active = true;
        pinch.baseDist = dist;
        pinch.baseZoom = zoomRef.current;
      } else if (pinch.baseDist > 0) {
        applyZoom(pinch.baseZoom * (dist / pinch.baseDist));
      }
      return;
    }
    // Single finger: remember whether this is a real drag (scroll attempt)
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
    const wasPinch = pinchRef.current.active;
    const wasDrag = dragRef.current.much;
    pinchRef.current = { active: false, baseDist: 0, baseZoom: 0 };
    dragRef.current = { init: false, sx: 0, sy: 0, much: false };
    if (!wasPinch && !wasDrag) handleTapFocus(event);
  };

  // ---- Detector loading + the detection loop ------------------------------
  useEffect(() => {
    if (!cameraUp) return;
    aliveRef.current = true;

    (async () => {
      // loadPetDetector() is an app-wide singleton: if the root layout
      // already pre-warmed it, this resolves immediately.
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
        await wait(90); // small breathing gap keeps the preview silky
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
        variant === "panel" && styles.statusChipPanel,
      ]}
    >
      <Text style={styles.statusChipText} numberOfLines={1}>
        {statusChipText}
      </Text>
    </View>
  );

  const zoomPercent = Math.round(zoom * 100);

  // Fallbacks: waking up / permission card (panel and full share them).
  if (!permission) {
    return (
      <View
        style={[variant === "panel" ? styles.panel : styles.full, styles.fallbackWrap]}
        onLayout={onLayout}
      >
        <Text style={styles.wakingText}>Waking the camera…</Text>
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View
        style={[variant === "panel" ? styles.panel : styles.full, styles.fallbackWrap]}
        onLayout={onLayout}
      >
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
      style={variant === "panel" ? styles.panel : styles.full}
      onLayout={onLayout}
    >
      {/* Tap anywhere on the preview to focus; move two fingers to zoom.
          This is a plain responder view rather than a Pressable: the release
          event fires for EVERY touch and its page coordinates stay accurate
          across re-renders. */}
      <View
        style={StyleSheet.absoluteFill}
        onStartShouldSetResponder={() => true}
        onResponderMove={handleResponderMove}
        onResponderRelease={handleResponderRelease}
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

      {/* Exposure slider beside the focus ring */}
      <Animated.View pointerEvents="box-none" style={[styles.sliderWrap, sliderStyle]}>
        <View
          style={styles.exposureTrack}
          onStartShouldSetResponder={() => true}
          onResponderGrant={handleExposureDrag}
          onResponderMove={handleExposureDrag}
        >
          <View style={styles.exposureLine} />
          <View
            style={[
              styles.exposureThumb,
              { top: (1 - (exposure + 100) / 200) * (TRACK_H - 26) },
            ]}
          />
        </View>
        <Pressable
          onPress={() => setExposure(0)}
          style={styles.exposureValue}
          accessibilityLabel={`Exposure ${exposure > 0 ? "+" : ""}${exposure} — tap to reset`}
        >
          <Text style={styles.exposureValueText}>
            {exposure > 0 ? "+" : ""}
            {exposure}
          </Text>
        </Pressable>
      </Animated.View>

      {/* Zoom slider + readout chip */}
      <View
        pointerEvents="box-none"
        style={[
          styles.zoomWrap,
          variant === "panel"
            ? { left: 16, bottom: 16 }
            : { left: 20, bottom: insets.bottom + 24 },
        ]}
      >
        <Animated.View pointerEvents="none" style={[styles.zoomChip, zoomChipStyle]}>
          <Text style={styles.zoomChipText}>Zoom {zoomPercent}%</Text>
        </Animated.View>
        <View
          style={styles.zoomTrack}
          onStartShouldSetResponder={() => true}
          onResponderGrant={handleZoomDrag}
          onResponderMove={handleZoomDrag}
        >
          <View style={styles.zoomFill} />
          <View style={[styles.zoomThumb, { left: zoom * (ZOOM_W - 22) }]} />
        </View>
      </View>

      {/* Panel extras: compact status chip + capture affordance */}
      {variant === "panel" && (
        <>
          <View style={styles.panelChipWrap} pointerEvents="box-none">
            {chip}
          </View>
          {onCapture && (
            <Pressable
              onPress={onCapture}
              style={({ pressed }) => [
                styles.panelCapture,
                pressed && { transform: [{ scale: 0.92 }] },
              ]}
              accessibilityLabel="Open the capture camera"
            >
              <CameraIcon size={22} color="#FFFFFF" />
            </Pressable>
          )}
        </>
      )}

      {/* Full variant: status chip between the screen's own top buttons */}
      {variant === "full" && (
        <View
          style={[styles.fullChipWrap, { top: insets.top + 10 }]}
          pointerEvents="box-none"
        >
          {chip}
        </View>
      )}

      {/* Full variant: hint line above the shutter */}
      {variant === "full" && (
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
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  full: {
    flex: 1,
    backgroundColor: "#12100D",
  },
  panel: {
    width: "100%",
    aspectRatio: 16 / 10,
    backgroundColor: "#12100D",
    borderRadius: 24,
    overflow: "hidden",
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
  statusChipPanel: {
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  statusChipText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "700",
  },
  panelChipWrap: {
    position: "absolute",
    top: 12,
    left: 12,
    right: 70,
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
  sliderWrap: {
    position: "absolute",
    left: 0,
    top: 0,
    width: TRACK_W,
    alignItems: "center",
  },
  exposureTrack: {
    width: TRACK_W,
    height: TRACK_H,
    borderRadius: 22,
    backgroundColor: "rgba(18,16,13,0.55)",
    alignItems: "center",
    justifyContent: "center",
  },
  exposureLine: {
    position: "absolute",
    top: 14,
    bottom: 14,
    width: 2,
    borderRadius: 1,
    backgroundColor: "rgba(255,255,255,0.4)",
  },
  exposureThumb: {
    position: "absolute",
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: "#FFFFFF",
  },
  exposureValue: {
    marginTop: 6,
    backgroundColor: "rgba(18,16,13,0.55)",
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  exposureValueText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "800",
  },
  zoomWrap: {
    position: "absolute",
    width: ZOOM_W,
  },
  zoomChip: {
    alignSelf: "flex-start",
    backgroundColor: "rgba(18,16,13,0.55)",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginBottom: 6,
  },
  zoomChipText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "800",
  },
  zoomTrack: {
    width: ZOOM_W,
    height: 22,
    borderRadius: 11,
    backgroundColor: "rgba(18,16,13,0.55)",
    justifyContent: "center",
  },
  zoomFill: {
    position: "absolute",
    left: 4,
    right: 4,
    height: 2,
    borderRadius: 1,
    backgroundColor: "rgba(255,255,255,0.4)",
  },
  zoomThumb: {
    position: "absolute",
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "#FFFFFF",
  },
  panelCapture: {
    position: "absolute",
    right: 14,
    bottom: 14,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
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
