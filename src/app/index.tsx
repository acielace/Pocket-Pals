import { useCallback, useState } from "react";
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  CatIcon,
  CloseIcon,
  DogIcon,
  PawIcon,
  TrashIcon,
} from "@/components/Icons";
import { listEntries, softDeleteEntry, type Entry } from "@/lib/database";
import { deletePhoto } from "@/lib/photoStore";
import { resolvePhotoSource } from "@/lib/seedPhotos";
import { colors } from "@/theme";

/**
 * The Collection tab: every pal you've met, straight from SQLite on the
 * phone. Cards are rendered with a plain wrapping row — personal
 * collections are small (dozens, not thousands), so a virtualized list
 * nested inside this ScrollView would only add complexity.
 *
 * No camera lives here — Pet Spotter only runs inside the capture screen
 * (the orange + button in the nav bar). Tapping a card opens the detail
 * view: full photo, the exact time and place it was saved, and a two-step
 * delete (Step 5) so test captures can be cleaned up.
 */

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

/**
 * Destructive-action tint, kept local to this screen — the shared palette in
 * theme.ts stays untouched (project rule). Warm red so it still fits.
 */
const DANGER = "#B3402A";
const DANGER_SOFT = "#EFCFC4";
const DANGER_TINT = "#FBEDE7";

/** "Dec 23 · 09:14" — local time, shown on the small cards. */
function formatWhenShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${MONTHS[d.getMonth()]} ${d.getDate()} · ${hh}:${mm}`;
}

/** "Met on Dec 23, 2025 at 09:14" — shown on the detail card. */
function formatWhenLong(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "When: unknown";
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `Met on ${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()} at ${hh}:${mm}`;
}

/** "25.0330, 121.5654 · ±8 m" — mirrors the capture screen's label. */
function formatPlace(entry: Entry): string | null {
  if (entry.latitude == null || entry.longitude == null) return null;
  const metres =
    entry.accuracyM != null ? ` · ±${Math.round(entry.accuracyM)} m` : "";
  return `${entry.latitude.toFixed(4)}, ${entry.longitude.toFixed(4)}${metres}`;
}

export default function CollectionScreen() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  // null = still loading (no flash of the empty card), [] = truly empty.
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [detail, setDetail] = useState<Entry | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Reload every time the tab gains focus: saving a pal on the capture
  // screen and coming back must show it immediately.
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      listEntries()
        .then((rows) => {
          if (alive) setEntries(rows);
        })
        .catch(() => {
          if (alive) setEntries([]);
        });
      return () => {
        alive = false;
        // Leaving the tab also closes the detail sheet so nothing stale
        // re-appears when the user comes back.
        setDetail(null);
        setConfirming(false);
      };
    }, [])
  );

  const openDetail = (entry: Entry) => {
    setConfirming(false);
    setDetail(entry);
  };

  const closeDetail = () => {
    setDetail(null);
    setConfirming(false);
  };

  // Two-step delete: first tap arms the confirm row, second tap (on the
  // red button) removes the entry. The row is only soft-deleted; the photo
  // file is erased for real (deletePhoto skips the bundled seed photos).
  const handleDelete = async () => {
    if (!detail || deleting) return;
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setDeleting(true);
    try {
      await softDeleteEntry(detail.id);
      deletePhoto(detail.photoUri);
      setEntries((prev) =>
        prev ? prev.filter((e) => e.id !== detail.id) : prev
      );
      closeDetail();
    } finally {
      setDeleting(false);
    }
  };

  const cardW = Math.floor((width - 20 * 2 - 12) / 2);
  const detailPhotoH = Math.round((width - 48) * 0.78);

  return (
    <View style={styles.screen}>
      <ScrollView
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
            <Text style={styles.subtitle}>
              Your real-life cat &amp; dog collection
            </Text>
          </View>
        </View>

        <View style={styles.chip}>
          <View style={styles.chipDot} />
          <Text style={styles.chipText}>
            Milestone 1 · Step 5 of 7 — your collection lives on this phone
          </Text>
        </View>

        {entries === null ? null : entries.length === 0 ? (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIcon}>
              <PawIcon size={40} color={colors.accent} />
            </View>
            <Text style={styles.emptyTitle}>No friends collected yet</Text>
            <Text style={styles.emptyBody}>
              Every cat and dog you meet becomes a card here — photo, place
              and time included. It all stays on your phone, even offline.
            </Text>
            <Text style={styles.emptyCta}>
              Tap the orange + to open Pet Spotter and capture your first pal
            </Text>
          </View>
        ) : (
          <View style={styles.grid}>
            {entries.map((entry) => {
              const isCat = entry.species === "cat";
              return (
                <Pressable
                  key={entry.id}
                  onPress={() => openDetail(entry)}
                  style={({ pressed }) => [
                    styles.card,
                    { width: cardW },
                    pressed && { opacity: 0.85, transform: [{ scale: 0.98 }] },
                  ]}
                >
                  <Image
                    source={resolvePhotoSource(entry.photoUri)}
                    style={[styles.cardPhoto, { height: cardW }]}
                    resizeMode="cover"
                  />
                  <View
                    style={[
                      styles.cardBadge,
                      { backgroundColor: isCat ? colors.teal : colors.accent },
                    ]}
                  >
                    {isCat ? (
                      <CatIcon size={12} color="#FFFFFF" />
                    ) : (
                      <DogIcon size={12} color="#FFFFFF" />
                    )}
                    <Text style={styles.cardBadgeText}>
                      {isCat ? "Cat" : "Dog"}
                    </Text>
                  </View>
                  <View style={styles.cardTimeChip}>
                    <Text style={styles.cardTimeText}>
                      {formatWhenShort(entry.takenAt)}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* Detail sheet: full photo + the exact time/place + two-step delete */}
      {detail && (
        <View style={StyleSheet.absoluteFill}>
          <ScrollView
            style={styles.detailScrim}
            contentContainerStyle={styles.detailContent}
          >
            <View style={styles.detailCard}>
              <Image
                source={resolvePhotoSource(detail.photoUri)}
                style={[styles.detailPhoto, { height: detailPhotoH }]}
                resizeMode="cover"
              />
              <Pressable
                style={styles.detailClose}
                onPress={closeDetail}
                accessibilityLabel="Close entry details"
              >
                <CloseIcon size={20} color="#FFFFFF" />
              </Pressable>

              <View style={styles.detailBody}>
                <View
                  style={[
                    styles.detailSpeciesPill,
                    {
                      backgroundColor:
                        detail.species === "cat"
                          ? colors.tealSoft
                          : colors.accentSoft,
                    },
                  ]}
                >
                  {detail.species === "cat" ? (
                    <CatIcon size={16} color={colors.teal} />
                  ) : (
                    <DogIcon size={16} color={colors.accentDeep} />
                  )}
                  <Text
                    style={[
                      styles.detailSpeciesText,
                      {
                        color:
                          detail.species === "cat"
                            ? colors.teal
                            : colors.accentDeep,
                      },
                    ]}
                  >
                    {detail.species === "cat" ? "Cat" : "Dog"}
                  </Text>
                </View>

                <Text style={styles.detailWhen}>
                  {formatWhenLong(detail.takenAt)}
                </Text>

                <View style={styles.detailPlaceRow}>
                  <Text style={styles.detailPlaceLabel}>Where · </Text>
                  <Text style={styles.detailPlaceValue}>
                    {formatPlace(detail) ?? "no place saved (location was off or hadn't landed yet)"}
                  </Text>
                </View>

                {detail.note && (
                  <Text style={styles.detailNote}>{detail.note}</Text>
                )}

                {!confirming ? (
                  <Pressable
                    style={({ pressed }) => [
                      styles.deleteButton,
                      pressed && { opacity: 0.7 },
                    ]}
                    onPress={handleDelete}
                    accessibilityLabel="Delete this entry"
                  >
                    <TrashIcon size={18} color={DANGER} />
                    <Text style={styles.deleteButtonText}>
                      Delete this entry
                    </Text>
                  </Pressable>
                ) : (
                  <View style={styles.confirmBox}>
                    <Text style={styles.confirmText}>
                      Delete for good? The photo is removed from this phone
                      too.
                    </Text>
                    <View style={styles.confirmRow}>
                      <Pressable
                        style={({ pressed }) => [
                          styles.confirmKeep,
                          pressed && { opacity: 0.7 },
                        ]}
                        onPress={() => setConfirming(false)}
                      >
                        <Text style={styles.confirmKeepText}>Keep</Text>
                      </Pressable>
                      <Pressable
                        style={({ pressed }) => [
                          styles.confirmDelete,
                          pressed && { opacity: 0.7 },
                          deleting && { opacity: 0.5 },
                        ]}
                        onPress={handleDelete}
                        disabled={deleting}
                      >
                        <Text style={styles.confirmDeleteText}>
                          {deleting ? "Deleting…" : "Delete"}
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                )}
              </View>
            </View>
          </ScrollView>
        </View>
      )}
    </View>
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
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 12,
    marginTop: 16,
  },
  card: {
    borderRadius: 20,
    backgroundColor: colors.card,
    borderWidth: 2,
    borderColor: colors.line,
    overflow: "hidden",
  },
  cardPhoto: {
    width: "100%",
    backgroundColor: colors.accentSoft,
  },
  cardBadge: {
    position: "absolute",
    top: 10,
    left: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  cardBadgeText: {
    fontSize: 11,
    fontWeight: "800",
    color: "#FFFFFF",
  },
  cardTimeChip: {
    position: "absolute",
    bottom: 10,
    left: 10,
    borderRadius: 999,
    backgroundColor: "rgba(18,16,13,0.62)",
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  cardTimeText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#FFFFFF",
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
    textAlign: "center",
    maxWidth: 280,
  },
  detailScrim: {
    flex: 1,
    backgroundColor: "rgba(63,46,34,0.55)",
  },
  detailContent: {
    flexGrow: 1,
    justifyContent: "center",
    padding: 24,
  },
  detailCard: {
    backgroundColor: colors.card,
    borderRadius: 26,
    overflow: "hidden",
  },
  detailPhoto: {
    width: "100%",
    backgroundColor: colors.accentSoft,
  },
  detailClose: {
    position: "absolute",
    top: 14,
    right: 14,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(18,16,13,0.55)",
    alignItems: "center",
    justifyContent: "center",
  },
  detailBody: {
    paddingHorizontal: 20,
    paddingVertical: 18,
  },
  detailSpeciesPill: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  detailSpeciesText: {
    fontSize: 13,
    fontWeight: "800",
  },
  detailWhen: {
    marginTop: 12,
    fontSize: 19,
    fontWeight: "800",
    color: colors.foreground,
    lineHeight: 26,
  },
  detailPlaceRow: {
    marginTop: 8,
    flexDirection: "row",
    flexWrap: "wrap",
  },
  detailPlaceLabel: {
    fontSize: 13,
    fontWeight: "700",
    color: colors.muted,
  },
  detailPlaceValue: {
    fontSize: 13,
    fontWeight: "700",
    color: colors.foreground,
    flexShrink: 1,
  },
  detailNote: {
    marginTop: 10,
    fontSize: 13,
    fontWeight: "600",
    lineHeight: 19,
    color: colors.muted,
  },
  deleteButton: {
    marginTop: 18,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: DANGER_SOFT,
    backgroundColor: DANGER_TINT,
    paddingVertical: 12,
    paddingHorizontal: 22,
  },
  deleteButtonText: {
    fontSize: 14,
    fontWeight: "800",
    color: DANGER,
  },
  confirmBox: {
    marginTop: 18,
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: DANGER_SOFT,
    backgroundColor: DANGER_TINT,
    padding: 14,
  },
  confirmText: {
    fontSize: 13,
    fontWeight: "700",
    lineHeight: 19,
    color: DANGER,
  },
  confirmRow: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 10,
    marginTop: 12,
  },
  confirmKeep: {
    borderRadius: 999,
    paddingVertical: 9,
    paddingHorizontal: 18,
    backgroundColor: colors.card,
  },
  confirmKeepText: {
    fontSize: 13,
    fontWeight: "800",
    color: colors.foreground,
  },
  confirmDelete: {
    borderRadius: 999,
    paddingVertical: 9,
    paddingHorizontal: 18,
    backgroundColor: DANGER,
  },
  confirmDeleteText: {
    fontSize: 13,
    fontWeight: "800",
    color: "#FFFFFF",
  },
});
