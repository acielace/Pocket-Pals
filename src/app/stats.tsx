import { useCallback, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { CatIcon, DogIcon, PawIcon } from "@/components/Icons";
import { getStats, type CollectionStats } from "@/lib/database";
import { colors } from "@/theme";

const STAT_CARDS = [
  { label: "Cats collected", key: "cats" as const, Icon: CatIcon, tint: colors.tealSoft },
  { label: "Dogs collected", key: "dogs" as const, Icon: DogIcon, tint: colors.accentSoft },
  { label: "Total encounters", key: "total" as const, Icon: PawIcon, tint: colors.accentSoft },
];

export default function StatsScreen() {
  const insets = useSafeAreaInsets();
  const [stats, setStats] = useState<CollectionStats>({
    total: 0,
    cats: 0,
    dogs: 0,
  });

  // Reload every time the screen comes into focus — so numbers stay true
  // even after Step 3 starts adding real encounters.
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      getStats().then((s) => {
        if (alive) setStats(s);
      });
      return () => {
        alive = false;
      };
    }, [])
  );

  return (
    <View
      style={[styles.screen, { paddingTop: insets.top + 20, paddingBottom: 120 }]}
    >
      <Text style={styles.title}>Collection Stats</Text>
      <Text style={styles.subtitle}>Your milestones at a glance</Text>

      <View style={styles.chip}>
        <View style={styles.chipDot} />
        <Text style={styles.chipText}>Live · read from the phone&apos;s database</Text>
      </View>

      <View style={styles.row}>
        {STAT_CARDS.map(({ label, key, Icon, tint }) => (
          <View key={label} style={styles.statCard}>
            <View style={[styles.statIcon, { backgroundColor: tint }]}>
              <Icon size={22} />
            </View>
            <Text style={styles.statValue}>{stats[key]}</Text>
            <Text style={styles.statLabel}>{label}</Text>
          </View>
        ))}
      </View>

      <View style={styles.infoCard}>
        <Text style={styles.infoText}>
          These numbers come straight from a{" "}
          <Text style={styles.infoBold}>SQLite database stored on this phone</Text>{" "}
          — they survive restarts and airplane mode. It currently holds{" "}
          <Text style={styles.infoBold}>
            {stats.total} encounter{stats.total === 1 ? "" : "s"}
          </Text>
          : 4 built-in test pals so far. Every pal you photograph now joins
          them.
        </Text>
      </View>

      {/* The shared nav bar lives in _layout.tsx (one instance for the app). */}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: 20,
  },
  title: {
    fontSize: 24,
    fontWeight: "800",
    color: colors.foreground,
  },
  subtitle: {
    fontSize: 13,
    fontWeight: "600",
    color: colors.muted,
    marginTop: 4,
  },
  chip: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.tealSoft,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 6,
    marginTop: 18,
  },
  chipDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.teal,
  },
  chipText: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.teal,
  },
  row: {
    flexDirection: "row",
    gap: 10,
    marginTop: 20,
  },
  statCard: {
    flex: 1,
    backgroundColor: colors.card,
    borderRadius: 24,
    paddingVertical: 16,
    paddingHorizontal: 8,
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.line,
  },
  statIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  statValue: {
    marginTop: 10,
    fontSize: 26,
    fontWeight: "800",
    color: colors.foreground,
  },
  statLabel: {
    marginTop: 2,
    fontSize: 10,
    fontWeight: "700",
    color: colors.muted,
    textAlign: "center",
  },
  infoCard: {
    marginTop: 20,
    backgroundColor: colors.card,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.line,
  },
  infoText: {
    fontSize: 13,
    fontWeight: "600",
    lineHeight: 20,
    color: colors.muted,
  },
  infoBold: {
    fontWeight: "800",
    color: colors.foreground,
  },
});
