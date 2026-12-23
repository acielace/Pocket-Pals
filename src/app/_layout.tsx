import { useEffect } from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { GestureHandlerRootView } from "react-native-gesture-handler";

import BottomNav from "@/components/BottomNav";
import { warmPetDetector } from "@/lib/petDetector";
import { colors } from "@/theme";

/** The camera screen is near-black; its route container must match so the
    fade transition can never flash the cream app background. */
const CAMERA_DARK = "#12100D";

export default function RootLayout() {
  // Pre-warm Pet Spotter's offline model at app startup. This only LOADS
  // the detection model (no camera involved, no inference): the load waits
  // for the JS thread to go idle, defers the multi-megabyte model.json
  // evaluation until it runs, and yields between every heavy phase — so
  // launching, rendering and tab switching stay smooth while it runs. The
  // GPU shader compilation happens on the capture screen's FIRST detection
  // cycle, where its cost hides behind the live native preview. The camera
  // itself mounts exclusively inside the capture screen and is released
  // when it closes.
  useEffect(() => {
    warmPetDetector();
  }, []);

  return (
    // REQUIRED by the pinch-to-zoom gesture: react-native-gesture-handler
    // refuses to recognize GestureDetector unless a GestureHandlerRootView
    // sits above it, and expo-router's Stack does NOT provide one on its
    // own (the device run proved it). Wrapping the whole app here is the
    // library's documented installation step — do not remove it, or the
    // capture screen's pinch zoom dies with a red DEV error.
    <GestureHandlerRootView style={{ flex: 1 }}>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerShown: false,
          animation: "fade",
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen
          name="add"
          options={{ contentStyle: { backgroundColor: CAMERA_DARK } }}
        />
        <Stack.Screen name="stats" />
        <Stack.Screen name="map" />
      </Stack>
      {/*
        ONE nav bar for the whole app, rendered above the navigator. Because
        this single instance survives every route change, its underline can
        slide continuously from tab to tab — per-screen copies could only fade
        out with the old screen and fade back in with the new one. The bar
        hides itself (slides down) while the camera screen is open.
      */}
      <BottomNav />
    </GestureHandlerRootView>
  );
}
