import { useEffect, useRef, useState } from "react";
import {
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type GestureResponderEvent,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { manipulateAsync } from "expo-image-manipulator";
import { router } from "expo-router";
import { CameraView, useCameraPermissions } from "expo-camera";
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

import {
  CatIcon,
  CloseIcon,
  DogIcon,
  SoundOffIcon,
  SoundOnIcon,
} from "@/components/Icons";
import { createEntry, newId, type Species } from "@/lib/database";
import { deletePhoto, savePhoto } from "@/lib/photoStore";
import {
  getSpotterError,
  loadPetDetector,
  type PetBox,
  type PetDetector,
} from "@/lib/petDetector";
import { colors } from "@/theme";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Two animation frames — lets React paint a status before a heavy task. */
const letItPaint = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  );

type ModelStatus = "loading" | "ready" | "slow" | "unavailable";

interface CapturedPhoto {
  uri: string;
  entryId: string;
  width: number;
  height: number;
}

/** Short, friendly reason for the spotter being offline. */
function shortSpotterReason(): string {
  const error = getSpotterError();
  if (/network|fetch|request/i.test(error)) return "needs internet once to download";
  if (/dtype|tensor|execute|model/i.test(error)) return "could not start the model";
  return "could not start";
}

export default function CameraScreen() {
  const insets = useSafeAreaInsets();
  const dims = useWindowDimensions();
  const [permission, requestPermission] = useCameraPermissions();

  const cameraRef = useRef<CameraView>(null);
  const screenRef = useRef({ w: dims.width, h: dims.height });

  const [captured, setCaptured] = useState<CapturedPhoto | null>(null);
  const [saving, setSaving] = useState(false);
  const [modelStatus, setModelStatus] = useState<ModelStatus>("loading");
  const [label, setLabel] = useState<string | null>(null);
  const [spotterCheck, setSpotterCheck] = useState<string | null>(null);
  const [soundOn, setSoundOn] = useState(true);

  // Refs the background detection loop reads (never stale, no re-renders).
  const detectorRef = useRef<PetDetector | null>(null);
  const aliveRef = useRef(false);
  const loopBusyRef = useRef(false);
  const capturedRef = useRef<CapturedPhoto | null>(null);
  const lastSeenRef = useRef(0);

  useEffect(() => {
    screenRef.current = { w: dims.width, h: dims.height };
  }, [dims]);

  // Remembered shutter sound preference (defaults to on).
  useEffect(() => {
    AsyncStorage.getItem("pp-shutter-sound")
      .then((value) => {
        if (value !== null) setSoundOn(value === "on");
      })
      .catch(() => {});
  }, []);

  const toggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    AsyncStorage.setItem("pp-shutter-sound", next ? "on" : "off").catch(() => {});
  };

  // ---- The homing focus box ---------------------------------------------
  // Four shared values drive the box: position + size, animated on the UI
  // thread. When a pet is spotted it springs onto their bounding box; while
  // nothing is in view it slowly roams the frame.
  const boxX = useSharedValue(120);
  const boxY = useSharedValue(280);
  const boxW = useSharedValue(120);
  const boxH = useSharedValue(120);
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
  // raw responder events + page coordinates so it works on EVERY tap.
  const tapX = useSharedValue(0);
  const tapY = useSharedValue(0);
  const ringOpacity = useSharedValue(0);
  const ringScale = useSharedValue(1);

  const RING = 74; // ring size in px

  const ringStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: tapX.value - RING / 2 },
      { translateY: tapY.value - RING / 2 },
      { scale: ringScale.value },
    ],
    opacity: ringOpacity.value,
  }));

  const handleTapFocus = (event: GestureResponderEvent) => {
    if (captured || saving) return; // no focus ring over the confirm sheet
    const { w, h } = screenRef.current;
    // pageX/pageY are coordinates in the app's root view. The previous
    // handler used locationX/locationY, which are relative to the touched
    // child on Android and drift to 0 once the screen re-renders (the
    // detection loop re-renders constantly) — that is why the ring stopped
    // following taps after the first one.
    const px = event.nativeEvent.pageX;
    const py = event.nativeEvent.pageY;
    if (!Number.isFinite(px) || !Number.isFinite(py)) return;
    const half = RING / 2 + 8;
    const topLimit = insets.top + 72 + half;
    const bottomLimit = h - insets.bottom - 200;
    const x = Math.min(Math.max(px, half), Math.max(half, w - half));
    const y = Math.min(
      Math.max(py, topLimit),
      Math.max(topLimit, Math.max(half, bottomLimit))
    );
    // Re-aim on every tap: assigning the shared values directly cancels the
    // previous ring animation, so the ring jumps to the new spot and replays
    // its pulse from the start.
    tapX.value = x;
    tapY.value = y;
    ringScale.value = 1.35;
    ringScale.value = withSpring(1, { damping: 15, stiffness: 240 });
    ringOpacity.value = 1;
    ringOpacity.value = withDelay(650, withTiming(0, { duration: 180 }));
  };

  /** Glide the box onto a pet's bounding box (photo coords → screen coords). */
  const lockOn = (pet: PetBox, photoW: number, photoH: number) => {
    const { w: screenW, h: screenH } = screenRef.current;
    // The preview fills the screen ("cover"), so the photo is cropped:
    // scale the photo up until both dimensions cover the screen.
    const scale = Math.max(screenW / photoW, screenH / photoH);
    const shownW = photoW * scale;
    const shownH = photoH * scale;
    const offsetX = (screenW - shownW) / 2;
    const offsetY = (screenH - shownH) / 2;

    const x = offsetX + pet.x * shownW;
    const y = offsetY + pet.y * shownH;
    const w = pet.width * shownW;
    const h = pet.height * shownH;

    const pad = 10; // grow the box slightly so brackets sit outside the pet
    boxX.value = withSpring(Math.max(8, x - pad), { damping: 20, stiffness: 180 });
    boxY.value = withSpring(Math.max(8, y - pad), { damping: 20, stiffness: 180 });
    boxW.value = withSpring(Math.max(60, w + pad * 2), { damping: 20, stiffness: 180 });
    boxH.value = withSpring(Math.max(60, h + pad * 2), { damping: 20, stiffness: 180 });
    setLabel(
      `${pet.label === "cat" ? "Cat" : "Dog"} · ${Math.round(pet.score * 100)}%`
    );
    labelOpacity.value = withTiming(1, { duration: 150 });
  };

  /** No pet in view: the box drifts to a new random spot in the frame. */
  const roam = () => {
    const { w: screenW, h: screenH } = screenRef.current;
    const size = 90 + Math.random() * 70;
    const x = 28 + Math.random() * Math.max(1, screenW - size - 56);
    const y = insets.top + 90 + Math.random() * Math.max(1, screenH * 0.5 - size);
    const glide = { duration: 1600, easing: Easing.inOut(Easing.quad) };
    boxX.value = withTiming(x, glide);
    boxY.value = withTiming(y, glide);
    boxW.value = withTiming(size, glide);
    boxH.value = withTiming(size, glide);
    setLabel(null);
    labelOpacity.value = withTiming(0, { duration: 200 });
  };

  // ---- Detector loading + the detection loop ----------------------------
  useEffect(() => {
    if (!permission?.granted) return;
    aliveRef.current = true;
    boxOpacity.value = withTiming(1, { duration: 400 });
    roam();

    (async () => {
      const detector = await loadPetDetector();
      if (!aliveRef.current) return;
      detectorRef.current = detector;
      setModelStatus(detector ? (detector.slow ? "slow" : "ready") : "unavailable");

      // The live loop only runs when the GPU backend is up — it snaps a
      // small photo about once a second and steers the homing box. On the
      // CPU path this would freeze the app, so there the spotter checks
      // each captured photo instead (see runCaptureCheck).
      while (aliveRef.current && detector && !detector.slow) {
        await wait(1100);
        const camera = cameraRef.current;
        const currentDetector = detectorRef.current;
        if (!currentDetector || !camera || capturedRef.current) continue;
        if (loopBusyRef.current) continue;
        loopBusyRef.current = true;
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
          // Shrink before decoding: a full-size photo would take seconds to
          // decode in JavaScript, a 384px one takes milliseconds.
          const small = await manipulateAsync(
            shotUri,
            [{ resize: { width: 384 } }],
            { base64: true, compress: 0.5 }
          );
          smallUri = small.uri;
          if (!small.base64 || !aliveRef.current) continue;
          const pet = await currentDetector.detect(
            small.base64,
            small.width,
            small.height
          );
          if (!aliveRef.current) continue;
          if (pet) {
            lastSeenRef.current = Date.now();
            lockOn(pet, photo.width, photo.height);
          } else if (Date.now() - lastSeenRef.current > 1800) {
            roam();
          }
        } catch {
          // Camera busy or a detector hiccup — the loop simply tries again.
        } finally {
          removeTemp(shotUri);
          removeTemp(smallUri);
          loopBusyRef.current = false;
        }
      }
    })();

    return () => {
      aliveRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [permission?.granted]);

  /** Delete a cache file left behind by a detection frame. */
  const removeTemp = (uri?: string) => {
    if (!uri) return;
    FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
  };

  /**
   * After a capture: ask the spotter what it sees, on the saved photo.
   * Works in both modes — fast on GPU, slower (a few seconds) on CPU.
   */
  const runCaptureCheck = async (photoUri: string) => {
    const detector = detectorRef.current;
    if (!detector) return;
    setSpotterCheck("Asking the spotter…");
    if (detector.slow) await letItPaint(); // paint the status before the heavy run
    let smallUri: string | undefined;
    try {
      const small = await manipulateAsync(
        photoUri,
        [{ resize: { width: 640 } }],
        { base64: true, compress: 0.6 }
      );
      smallUri = small.uri;
      if (!small.base64) {
        setSpotterCheck(null);
        return;
      }
      const pet = await detector.detect(small.base64, small.width, small.height);
      setSpotterCheck(
        pet
          ? `Looks like a ${pet.label === "cat" ? "cat" : "dog"} · ${Math.round(
              pet.score * 100
            )}% — tap to confirm`
          : "No pet spotted — you decide"
      );
    } catch {
      setSpotterCheck(null);
    } finally {
      removeTemp(smallUri);
    }
  };

  /** Close the camera: dismiss if there is history, otherwise go home. */
  const closeCamera = () => {
    if (router.canDismiss()) {
      router.dismiss();
    } else {
      router.navigate("/");
    }
  };

  // ---- Capture + confirm -------------------------------------------------
  const handleShutter = async () => {
    const camera = cameraRef.current;
    if (!camera || captured || saving) return;
    setSaving(true);
    try {
      const photo = await camera.takePictureAsync({
        quality: 0.9,
        base64: false,
        exif: false,
        shutterSound: soundOn, // the user's toggle
      });
      if (!photo?.uri) return;
      const entryId = newId();
      const uri = await savePhoto(photo.uri, entryId);
      const shot = { uri, entryId, width: photo.width, height: photo.height };
      capturedRef.current = shot;
      setCaptured(shot);
      runCaptureCheck(uri);
    } catch {
      // Shutter failed (camera busy from a detection frame) — try again.
    } finally {
      setSaving(false);
    }
  };

  const handleRetake = () => {
    if (!captured) return;
    deletePhoto(captured.uri);
    capturedRef.current = null;
    setCaptured(null);
    setSpotterCheck(null);
  };

  const handleSpecies = async (species: Species) => {
    if (!captured || saving) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      await createEntry({
        id: captured.entryId,
        species,
        photoUri: captured.uri,
        takenAt: now,
        latitude: null, // arrives with Step 4 (GPS)
        longitude: null,
        accuracyM: null,
        note: null,
        createdAt: now,
        updatedAt: now,
        deleted: false,
        syncedAt: null,
      });
      capturedRef.current = null;
      setCaptured(null);
      setSpotterCheck(null);
      router.navigate("/");
    } catch {
      setSaving(false); // keep the photo so the user can retry
    }
  };

  // ---- Views --------------------------------------------------------------
  if (!permission) {
    // The permission hook is still waking up (normally a blink). We already
    // render the close button so the camera can never become a trap.
    return (
      <View style={styles.screen}>
        <View style={[styles.topBar, { top: insets.top + 10 }]}>
          <Pressable
            onPress={closeCamera}
            style={({ pressed }) => [styles.topButton, pressed && { opacity: 0.7 }]}
          >
            <CloseIcon size={22} color="#FFFFFF" />
          </Pressable>
        </View>
        <View style={styles.wakingWrap}>
          <Text style={styles.wakingText}>Waking the camera…</Text>
        </View>
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={styles.screen}>
        <View style={[styles.topBar, { top: insets.top + 10 }]}>
          <Pressable
            onPress={closeCamera}
            style={({ pressed }) => [styles.topButton, pressed && { opacity: 0.7 }]}
          >
            <CloseIcon size={22} color="#FFFFFF" />
          </Pressable>
        </View>
        <View style={styles.permissionCard}>
          <Text style={styles.permissionTitle}>Camera access needed</Text>
          <Text style={styles.permissionBody}>
            Pocket Pals photographs real cats and dogs. Allow the camera to
            collect your first pal — no gallery uploads, ever.
          </Text>
          <Pressable style={styles.permissionButton} onPress={requestPermission}>
            <Text style={styles.permissionButtonText}>Allow camera</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const statusChipText =
    modelStatus === "loading"
      ? "Pet spotter waking up…"
      : modelStatus === "ready"
        ? "Pet spotter live"
        : modelStatus === "slow"
          ? "Pet spotter (power-saving)"
          : "Spotter offline — roaming";

  const hintText =
    modelStatus === "ready" && !label
      ? "Point at a cat or dog — the box will find them"
      : modelStatus === "ready" && label
        ? "Locked on! Shutter works anytime"
        : modelStatus === "slow"
          ? "Spotter checks each photo you take"
          : modelStatus === "unavailable"
            ? `Shutter works anytime — spotter ${shortSpotterReason()}`
            : "Shutter works anytime";

  return (
    <View style={styles.screen}>
      {/* Tap anywhere on the preview to focus. This is a plain responder
          view rather than a Pressable: the release event fires for EVERY
          touch and its page coordinates stay accurate across re-renders. */}
      <View
        style={StyleSheet.absoluteFill}
        onStartShouldSetResponder={() => true}
        onResponderRelease={handleTapFocus}
      >
        <CameraView
          ref={cameraRef}
          style={StyleSheet.absoluteFill}
          facing="back"
          animateShutter={false}
        />
      </View>

      {/* Top bar: close + pet-spotter status + shutter sound toggle */}
      <View style={[styles.topBar, { top: insets.top + 10 }]}>
        <Pressable
          onPress={closeCamera}
          style={({ pressed }) => [styles.topButton, pressed && { opacity: 0.7 }]}
        >
          <CloseIcon size={22} color="#FFFFFF" />
        </Pressable>
        <View
          style={[
            styles.statusChip,
            modelStatus === "ready" && { backgroundColor: "rgba(79,163,165,0.85)" },
            modelStatus === "unavailable" && {
              backgroundColor: "rgba(217,111,36,0.85)",
            },
          ]}
        >
          <Text style={styles.statusChipText}>{statusChipText}</Text>
        </View>
        <Pressable
          onPress={toggleSound}
          accessibilityLabel={
            soundOn ? "Shutter sound on — tap to mute" : "Shutter sound off — tap to unmute"
          }
          style={({ pressed }) => [
            styles.topButton,
            styles.soundButton,
            pressed && { opacity: 0.7 },
          ]}
        >
          {soundOn ? (
            <SoundOnIcon size={20} color="#FFFFFF" />
          ) : (
            <SoundOffIcon size={20} color="#FFFFFF" />
          )}
        </Pressable>
      </View>

      {/* The homing focus box */}
      <Animated.View pointerEvents="none" style={[styles.focusBox, boxStyle]}>
        <View style={styles.cornerTL} />
        <View style={styles.cornerTR} />
        <View style={styles.cornerBL} />
        <View style={styles.cornerBR} />
        <Animated.View style={[styles.boxLabel, labelStyle]}>
          {label && <Text style={styles.boxLabelText}>{label}</Text>}
        </Animated.View>
      </Animated.View>

      {/* The tap-to-focus ring */}
      <Animated.View pointerEvents="none" style={[styles.tapRing, ringStyle]}>
        <View style={styles.cornerTL} />
        <View style={styles.cornerTR} />
        <View style={styles.cornerBL} />
        <View style={styles.cornerBR} />
      </Animated.View>

      {/* Shutter */}
      <View style={[styles.shutterRow, { bottom: insets.bottom + 118 }]}>
        <Text style={styles.hintText}>{hintText}</Text>
        <Pressable
          onPress={handleShutter}
          disabled={saving}
          style={({ pressed }) => [
            styles.shutter,
            pressed && { transform: [{ scale: 0.92 }] },
            saving && { opacity: 0.5 },
          ]}
        >
          <View style={styles.shutterInner} />
        </Pressable>
      </View>

      {/* Confirm sheet after the shutter */}
      {captured && (
        <View style={StyleSheet.absoluteFill}>
          <View style={styles.confirmScrim}>
            <Image
              source={{ uri: captured.uri }}
              style={styles.confirmPhoto}
              resizeMode="cover"
            />
            <Text style={styles.confirmTitle}>Who did you meet?</Text>
            <Text style={styles.confirmBody}>
              Tap the species — the photo, date and time are saved automatically.
            </Text>
            {spotterCheck && (
              <Text style={styles.spotterNote}>{spotterCheck}</Text>
            )}
            <View style={styles.confirmRow}>
              <Pressable
                style={({ pressed }) => [
                  styles.speciesButton,
                  { backgroundColor: colors.teal },
                  pressed && { opacity: 0.85 },
                ]}
                disabled={saving}
                onPress={() => handleSpecies("cat")}
              >
                <CatIcon size={26} color="#FFFFFF" />
                <Text style={styles.speciesButtonText}>Cat</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [
                  styles.speciesButton,
                  { backgroundColor: colors.accent },
                  pressed && { opacity: 0.85 },
                ]}
                disabled={saving}
                onPress={() => handleSpecies("dog")}
              >
                <DogIcon size={26} color="#FFFFFF" />
                <Text style={styles.speciesButtonText}>Dog</Text>
              </Pressable>
            </View>
            <Pressable
              style={styles.retakeButton}
              disabled={saving}
              onPress={handleRetake}
            >
              <Text style={styles.retakeText}>Retake</Text>
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: "#12100D",
  },
  wakingWrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  wakingText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 14,
    fontWeight: "700",
  },
  permissionCard: {
    marginTop: 140,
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
  topBar: {
    position: "absolute",
    left: 20,
    right: 20,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  topButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: "rgba(18,16,13,0.55)",
    alignItems: "center",
    justifyContent: "center",
  },
  soundButton: {
    marginLeft: "auto",
  },
  statusChip: {
    backgroundColor: "rgba(18,16,13,0.55)",
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  statusChipText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "700",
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
  shutterRow: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
    gap: 14,
  },
  hintText: {
    color: "rgba(255,255,255,0.85)",
    fontSize: 13,
    fontWeight: "700",
    textAlign: "center",
    paddingHorizontal: 40,
  },
  shutter: {
    width: 84,
    height: 84,
    borderRadius: 42,
    borderWidth: 4,
    borderColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  shutterInner: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: "#FFFFFF",
  },
  confirmScrim: {
    flex: 1,
    backgroundColor: "rgba(18,16,13,0.94)",
    paddingHorizontal: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  confirmPhoto: {
    width: "100%",
    height: "52%",
    borderRadius: 24,
    backgroundColor: "rgba(255,255,255,0.06)",
  },
  confirmTitle: {
    marginTop: 22,
    fontSize: 22,
    fontWeight: "800",
    color: "#FFFFFF",
  },
  confirmBody: {
    marginTop: 6,
    fontSize: 13,
    fontWeight: "600",
    lineHeight: 19,
    color: "rgba(255,255,255,0.7)",
    textAlign: "center",
  },
  spotterNote: {
    marginTop: 12,
    fontSize: 13,
    fontWeight: "800",
    color: colors.accentSoft,
    textAlign: "center",
  },
  confirmRow: {
    flexDirection: "row",
    gap: 12,
    marginTop: 20,
  },
  speciesButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 999,
    paddingVertical: 14,
    paddingHorizontal: 30,
  },
  speciesButtonText: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "800",
  },
  retakeButton: {
    marginTop: 14,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.5)",
    paddingVertical: 10,
    paddingHorizontal: 26,
  },
  retakeText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
  },
});
