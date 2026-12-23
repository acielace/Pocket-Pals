import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "expo-router";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ChartIcon, PawIcon, PlusIcon } from "@/components/Icons";
import { colors } from "@/theme";

/** Size of the sliding underline. */
const UNDERLINE_WIDTH = 36;

/** Spring config for the glide between tabs. */
const SPRING = { damping: 20, stiffness: 220, mass: 0.8 };

/** How far (px) the whole bar slides down when the camera covers the screen. */
const HIDE_DISTANCE = 160;

/** The two routes that count as "tabs". */
type Tab = "/" | "/stats";

/**
 * ONE nav bar for the entire app (mounted in _layout.tsx, above the
 * navigator). This is what makes the underline behave like a real tab
 * indicator: the same underline view stays alive across route changes and
 * simply glides from the old tab to the new one. The previous design — one
 * nav copy per screen — could never slide, because each copy faded out
 * together with its own screen while the next copy faded in.
 */
export default function BottomNav() {
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();

  // Each tab's measured position lives in a "shared value" — a plain number
  // slot that animations read directly on the UI thread. Writing to it never
  // triggers a React re-render, which is exactly what made the old pill
  // jitter (measure → state update → re-render → measure again...).
  const collectionX = useSharedValue(0);
  const collectionW = useSharedValue(0);
  const statsX = useSharedValue(0);
  const statsW = useSharedValue(0);

  const lineX = useSharedValue(0);
  const lineOpacity = useSharedValue(0);
  const placedRef = useRef(false);

  // 0 = bar shown, 1 = bar hidden (camera covers the whole screen).
  const hide = useSharedValue(0);

  /** The tab this bar should sit on right now (null on /add etc.). */
  const activeTab: Tab | null =
    pathname === "/" ? "/" : pathname.startsWith("/stats") ? "/stats" : null;

  /** The one route that covers the whole screen hides the bar. */
  const onCamera = pathname.startsWith("/add");

  useEffect(() => {
    hide.value = withTiming(onCamera ? 1 : 0, { duration: 200 });
  }, [onCamera, hide]);

  /** Center x for the underline on a tab — null until that tab is measured. */
  const centerFor = (tab: Tab): number | null => {
    const x = tab === "/stats" ? statsX.value : collectionX.value;
    const w = tab === "/stats" ? statsW.value : collectionW.value;
    if (!w || !Number.isFinite(x) || !Number.isFinite(w)) return null;
    return x + w / 2 - UNDERLINE_WIDTH / 2;
  };

  /**
   * Put the underline where it belongs. Called on mount, on every tab
   * measurement and on every route change — always safe to call twice.
   */
  const placeLine = () => {
    if (!activeTab) {
      // Non-tab screens (the camera hides the whole bar; /map shows it but
      // owns no slot) must not keep a stale underline — fade it out instead.
      lineOpacity.value = withTiming(0, { duration: 120 });
      return;
    }
    const target = centerFor(activeTab);
    if (target === null) return; // not measured yet — onLayout calls us again

    if (!placedRef.current) {
      // Very first placement of the session: appear in place, no glide.
      lineX.value = target;
      lineOpacity.value = withTiming(1, { duration: 150 });
      placedRef.current = true;
      return;
    }

    // Every later placement is a real tab switch (or a re-measure):
    // the underline stays visible and springs across to the new tab.
    lineX.value = withSpring(target, SPRING);
    lineOpacity.value = withTiming(1, { duration: 100 });
  };

  // Re-aim whenever the active route changes.
  useEffect(() => {
    placeLine();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  /** Store one tab's measured position — no state, no re-render, no loop. */
  const measureSlot =
    (slotX: SharedValue<number>, slotW: SharedValue<number>) =>
    (event: LayoutChangeEvent): void => {
      const { x, width } = event.nativeEvent.layout;
      if (slotX.value !== x || slotW.value !== width) {
        slotX.value = x;
        slotW.value = width;
        placeLine();
      }
    };

  // Turns the shared values into styles the underline reads every frame.
  const lineStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: lineX.value }],
    opacity: lineOpacity.value,
  }));

  // Slides the whole bar out of sight while the camera is open.
  const navStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: hide.value * (HIDE_DISTANCE + insets.bottom) }],
    opacity: 1 - hide.value,
  }));

  return (
    <Animated.View
      pointerEvents={onCamera ? "none" : "box-none"}
      style={[
        styles.wrapper,
        { paddingBottom: Math.max(insets.bottom, 10) },
        navStyle,
      ]}
    >
      <View style={styles.bar}>
        {/* The sliding underline — a small accent bar at the top edge that
            glides from the old tab to the new one. */}
        <Animated.View pointerEvents="none" style={[styles.underline, lineStyle]} />

        <Pressable
          onPress={() => router.navigate("/")}
          onLayout={measureSlot(collectionX, collectionW)}
          style={styles.item}
          android_ripple={{ color: colors.line, borderless: true }}
        >
          <PawIcon size={24} color={pathname === "/" ? colors.accent : colors.muted} />
          <Text
            style={[styles.itemLabel, pathname === "/" && { color: colors.accent }]}
          >
            Collection
          </Text>
        </Pressable>

        <View style={styles.gap} />

        <Pressable
          onPress={() => router.navigate("/stats")}
          onLayout={measureSlot(statsX, statsW)}
          style={styles.item}
          android_ripple={{ color: colors.line, borderless: true }}
        >
          <ChartIcon
            size={24}
            color={pathname.startsWith("/stats") ? colors.accent : colors.muted}
          />
          <Text
            style={[
              styles.itemLabel,
              pathname.startsWith("/stats") && { color: colors.accent },
            ]}
          >
            Stats
          </Text>
        </Pressable>
      </View>

      <Pressable
        onPress={() => router.navigate("/add")}
        style={({ pressed }) => [
          styles.addBtn,
          pressed && { transform: [{ scale: 0.94 }] },
        ]}
        android_ripple={{ color: colors.accentDeep, borderless: true, radius: 32 }}
      >
        <PlusIcon size={30} color="#FFFFFF" />
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
  },
  bar: {
    width: "100%",
    maxWidth: 512,
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    borderLeftWidth: 1,
    borderLeftColor: colors.line,
    borderRightWidth: 1,
    borderRightColor: colors.line,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 40,
    paddingTop: 12,
  },
  underline: {
    position: "absolute",
    top: 10,
    left: 0,
    width: UNDERLINE_WIDTH,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.accent,
  },
  item: {
    alignItems: "center",
    gap: 2,
    padding: 4,
  },
  itemLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: colors.muted,
  },
  gap: {
    width: 64,
  },
  addBtn: {
    position: "absolute",
    top: -28,
    left: "50%",
    marginLeft: -32,
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 4,
    borderColor: colors.background,
    shadowColor: colors.accent,
    shadowOpacity: 0.4,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
});
