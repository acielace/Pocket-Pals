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
  // Pre-warm Pet Spotter's offline model the moment the app process starts,
  // so the live view is ready as early as possible — long before anyone
  // opens the capture screen.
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
