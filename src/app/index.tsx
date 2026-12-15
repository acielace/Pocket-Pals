import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { PawIcon } from "@/components/Icons";
import { colors } from "@/theme";

export default function CollectionScreen() {
  const insets = useSafeAreaInsets();

  return (
    <View
      style={[styles.screen, { paddingTop: insets.top + 20, paddingBottom: 120 }]}
    >
      <View style={styles.header}>
        <View style={styles.logoBox}>
          <PawIcon size={26} color={colors.accent} />
        </View>
        <View>
          <Text style={styles.title}>Pocket Pals</Text>
          <Text style={styles.subtitle}>Your real-life cat &amp; dog collection</Text>
        </View>
      </View>

      <View style={styles.chip}>
        <View style={styles.chipDot} />
        <Text style={styles.chipText}>
          Milestone 1 · Step 3 of 7 — the camera is live
        </Text>
      </View>

      <View style={styles.emptyCard}>
        <View style={styles.emptyIcon}>
          <PawIcon size={40} color={colors.accent} />
        </View>
        <Text style={styles.emptyTitle}>No friends collected yet</Text>
        <Text style={styles.emptyBody}>
          Every cat and dog you meet becomes a card here — photo, place and
          time included. It all stays on your phone, even offline.
        </Text>
        <Text style={styles.emptyCta}>
          Tap the big orange + button below to begin
        </Text>
        <Text style={styles.emptyNote}>
          (Saved pals appear here as cards once the gallery arrives in Step 5)
        </Text>
      </View>

      {/*
        The nav bar used to be rendered here, inside each screen. It now
        lives once in _layout.tsx — see the note there — so its underline
        can slide between tabs instead of fading out with this screen.
      */}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: 20,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  logoBox: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: colors.accentSoft,
    alignItems: "center",
    justifyContent: "center",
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
    marginTop: 2,
  },
  chip: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.accentSoft,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 6,
    marginTop: 18,
  },
  chipDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.accent,
  },
  chipText: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.accentDeep,
  },
  emptyCard: {
    marginTop: 24,
    backgroundColor: colors.card,
    borderRadius: 24,
    borderWidth: 2,
    borderColor: colors.line,
    borderStyle: "dashed",
    paddingHorizontal: 28,
    paddingVertical: 44,
    alignItems: "center",
  },
  emptyIcon: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: colors.accentSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyTitle: {
    marginTop: 20,
    fontSize: 18,
    fontWeight: "800",
    color: colors.foreground,
  },
  emptyBody: {
    marginTop: 8,
    fontSize: 14,
    fontWeight: "600",
    lineHeight: 22,
    color: colors.muted,
    textAlign: "center",
    maxWidth: 280,
  },
  emptyCta: {
    marginTop: 24,
    fontSize: 14,
    fontWeight: "800",
    color: colors.accentDeep,
  },
  emptyNote: {
    marginTop: 6,
    fontSize: 12,
    fontWeight: "600",
    color: colors.muted,
  },
});
