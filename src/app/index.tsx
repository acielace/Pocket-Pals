import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { PawIcon } from "@/components/Icons";
import { colors } from "@/theme";

/**
 * The Collection tab: the user's gathered cats and dogs, nothing else.
 *
 * No camera lives here — Pet Spotter only runs inside the capture screen
 * (the orange + button in the nav bar), and its offline model is warmed up
 * at app startup by the root layout, so opening the capture screen never
 * waits on model loading.
 */
export default function CollectionScreen() {
  const insets = useSafeAreaInsets();

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[
        styles.content,
        { paddingTop: insets.top + 20, paddingBottom: 130 },
      ]}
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
          Milestone 1 · Step 3 of 7 — Pet Spotter warms up at launch
        </Text>
      </View>

      {/*
        The collection itself. Cards appear here from the SQLite database —
        photo, place and time included — all stored on the phone.
      */}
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
          Tap the orange + to open Pet Spotter and capture your first pal
        </Text>
        <Text style={styles.emptyNote}>
          (Saved pals appear here as cards once the gallery arrives in Step 5)
        </Text>
      </View>

      {/*
        The nav bar lives once in _layout.tsx, so its underline can slide
        between tabs instead of fading out with this screen.
      */}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    paddingHorizontal: 20,
    gap: 4,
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
    marginTop: 20,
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
