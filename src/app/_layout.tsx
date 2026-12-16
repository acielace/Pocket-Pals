import { useEffect } from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";

import BottomNav from "@/components/BottomNav";
import { warmPetDetector } from "@/lib/petDetector";
import { colors } from "@/theme";

/** The camera screen is near-black; its route container must match so the
    fade transition can never flash the cream app background. */
const CAMERA_DARK = "#12100D";

export default function RootLayout() {
  // Pre-warm Pet Spotter's offline model at app startup. This only LOADS
  // the detection model (no camera involved): the load waits for the JS
  // thread to go idle and yields between every heavy phase, so launching,
  // rendering and tab switching stay smooth while it runs — by the time the
  // user opens the capture screen, Pet Spotter is already prepared and
  // detection starts instantly. The camera itself mounts exclusively inside
  // the capture screen and is released when it closes.
  useEffect(() => {
    warmPetDetector();
  }, []);

  return (
    <>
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
      </Stack>
      {/*
        ONE nav bar for the whole app, rendered above the navigator. Because
        this single instance survives every route change, its underline can
        slide continuously from tab to tab — per-screen copies could only fade
        out with the old screen and fade back in with the new one. The bar
        hides itself (slides down) while the camera screen is open.
      */}
      <BottomNav />
    </>
  );
}
