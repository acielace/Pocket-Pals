/**
 * The capture screen: full-bleed Pet Spotter Live view + the shutter flow.
 *
 * Everything about the LIVE camera — the homing focus box, the percentage
 * badge, tap-to-focus and pinch-to-zoom — lives in the shared
 * PetSpotterLive component. This is the only camera surface in the app;
 * the Collection tab holds no camera at all. This file adds the capture
 * chrome: close button, shutter-sound toggle, shutter button and the
 * "who did you meet?" confirm sheet.
 */
import { useEffect, useRef, useState } from "react";
import {
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { manipulateAsync } from "expo-image-manipulator";
import { router } from "expo-router";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as FileSystem from "expo-file-system/legacy";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import PetSpotterLive from "@/components/PetSpotterLive";
import {
  CatIcon,
  CloseIcon,
  DogIcon,
  SoundOffIcon,
  SoundOnIcon,
} from "@/components/Icons";
import { createEntry, newId, type Species } from "@/lib/database";
import { deletePhoto, savePhoto } from "@/lib/photoStore";
import { loadPetDetector } from "@/lib/petDetector";
import { colors } from "@/theme";

interface CapturedPhoto {
  uri: string;
  entryId: string;
  width: number;
  height: number;
}

/** Delete a cache file left behind by a spotter check. */
const removeTemp = (uri?: string) => {
  if (!uri) return;
  FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
};

export default function CameraScreen() {
  const insets = useSafeAreaInsets();
  const [permission] = useCameraPermissions();

  const cameraRef = useRef<CameraView | null>(null);

  const [captured, setCaptured] = useState<CapturedPhoto | null>(null);
  const [saving, setSaving] = useState(false);
  const [spotterCheck, setSpotterCheck] = useState<string | null>(null);
  const [soundOn, setSoundOn] = useState(true);

  const capturedRef = useRef<CapturedPhoto | null>(null);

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

  /** Close the camera: dismiss if there is history, otherwise go home. */
  const closeCamera = () => {
    if (router.canDismiss()) {
      router.dismiss();
    } else {
      router.navigate("/");
    }
  };

  /**
   * After a capture: ask the spotter what it sees, on the saved photo.
   * The live loop is paused while the confirm sheet is open (suspended),
   * so the camera is free for this full-quality shot.
   */
  const runCaptureCheck = async (photoUri: string) => {
    const detector = await loadPetDetector();
    if (!detector) return;
    setSpotterCheck("Asking the spotter…");
    if (detector.slow) {
      // Paint the status before the heavy run on the slow CPU path.
      requestAnimationFrame(() => requestAnimationFrame(() => {}));
    }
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
      // Shutter failed (camera busy from a spotter frame) — try again.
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

  const cameraReady = Boolean(permission?.granted);

  return (
    <View style={styles.screen}>
      {/* The live view: spotter box, percentage, tap-focus, pinch-zoom */}
      <PetSpotterLive
        cameraRef={cameraRef}
        suspended={!!captured || saving}
      />

      {/* Top bar: close + shutter sound toggle (status chip is in the live view) */}
      {cameraReady && (
        <View style={[styles.topBar, { top: insets.top + 10 }]} pointerEvents="box-none">
          <Pressable
            onPress={closeCamera}
            style={({ pressed }) => [styles.topButton, pressed && { opacity: 0.7 }]}
          >
            <CloseIcon size={22} color="#FFFFFF" />
          </Pressable>
          <Pressable
            onPress={toggleSound}
            accessibilityLabel={
              soundOn ? "Shutter sound on — tap to mute" : "Shutter sound off — tap to unmute"
            }
            style={({ pressed }) => [
              styles.topButton,
              { marginLeft: "auto" },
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
      )}

      {/* Shutter */}
      {cameraReady && (
        <View style={[styles.shutterRow, { bottom: insets.bottom + 118 }]} pointerEvents="box-none">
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
      )}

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
  topBar: {
    position: "absolute",
    left: 20,
    right: 20,
    flexDirection: "row",
    alignItems: "center",
  },
  topButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: "rgba(18,16,13,0.55)",
    alignItems: "center",
    justifyContent: "center",
  },
  shutterRow: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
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
