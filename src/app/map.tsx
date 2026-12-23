import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Component,
} from "react";
import {
  WebView as RNCWebView,
  type WebViewMessageEvent,
  type WebViewProps,
} from "react-native-webview";
import * as Location from "expo-location";
import {
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { router, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  ArrowLeftIcon,
  CatIcon,
  CloseIcon,
  DogIcon,
  MapPinIcon,
} from "@/components/Icons";
import { listEntries, type Entry } from "@/lib/database";
import { buildMapPageHtml, type MapUserData } from "@/lib/mapPage";
import { getPhotoDataUri } from "@/lib/mapThumbnails";
import { resolvePhotoSource } from "@/lib/seedPhotos";
import { colors } from "@/theme";

/**
 * The Pet Map (Milestone 2): every pal pinned on REAL streets at the exact
 * coordinates the capture screen grabbed (Step 4). The map itself is a
 * WebView running Leaflet with OpenStreetMap tiles — react-native-maps is
 * gone from Expo Go, and the web view keeps the engine fully bundled
 * offline (only the tile images need internet; see src/lib/mapPage.ts).
 *
 * Photo pins are circular profile pictures of each pal, ring-colored by
 * species (cat teal / dog orange) just like the collection badges. Tapping
 * a pin posts a message back to React Native, which opens the detail card
 * here — photo, when, where, note — without ever touching the WebView.
 *
 * The map page boots once per mount; data updates (new captures, the user
 * fix) are pushed in via injectJavaScript, so the view never remounts and
 * the zoom/pan state survives focus changes.
 */

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

/** "Met on Dec 23, 2025 at 09:14" — same wording as the collection card. */
function formatWhenLong(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "When: unknown";
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `Met on ${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()} at ${hh}:${mm}`;
}

/** "25.0330, 121.5654 · ±8 m" — same wording as the collection card. */
function formatPlace(entry: Entry): string | null {
  if (entry.latitude == null || entry.longitude == null) return null;
  const metres =
    entry.accuracyM != null ? ` · ±${Math.round(entry.accuracyM)} m` : "";
  return `${entry.latitude.toFixed(4)}, ${entry.longitude.toFixed(4)}${metres}`;
}

/** Only entries with both coordinates can become pins. */
function hasCoords(
  e: Entry
): e is Entry & { latitude: number; longitude: number } {
  return e.latitude != null && e.longitude != null;
}

interface PageMessage {
  type?: string;
  id?: string;
  state?: string;
}

/** Only the class methods the map screen actually calls. */
interface WebViewHandle {
  injectJavaScript: (script: string) => void;
}

/** The re-typed WebView instance: a real component + the imperative handle. */
type WebViewInstance = Component<WebViewProps> & WebViewHandle;

/**
 * react-native-webview 14.0.1 ships a broken root type: the exported class
 * is declared as `WebView<P = undefined> extends Component<WebViewProps & P>`,
 * which collapses its props to `never`, so JSX rejects EVERY prop. The
 * package's own lib/WebView.d.ts types the same export as a plain component
 * — so we retype it locally (runtime is untouched, it is the same class):
 * a real class constructor over the union props, with the imperative
 * handle (injectJavaScript) intersected onto the instance for the ref.
 */
const WebView = RNCWebView as unknown as new (
  props: WebViewProps
) => WebViewInstance;

export default function PetMapScreen() {
  const insets = useSafeAreaInsets();

  // null = still loading (no flash of a wrong count), [] = truly empty.
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [html, setHtml] = useState<string | null>(null);
  const [tiles, setTiles] = useState<"unknown" | "ok" | "error">("unknown");
  const [selected, setSelected] = useState<Entry | null>(null);
  // Bump when a user fix arrives so the data-push effect re-runs.
  const [userTick, setUserTick] = useState(0);

  const webRef = useRef<WebViewInstance | null>(null);
  // Latest marker payload — flushed when the page announces it is ready,
  // in case an update was computed before the WebView finished booting.
  const latestDataRef = useRef<string | null>(null);
  const userRef = useRef<MapUserData | null>(null);

  // Reload on every focus: a pal captured a minute ago must appear here.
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
        setSelected(null);
      };
    }, [])
  );

  // Build the page ONCE (assets -> text -> HTML). The WebView mounts with
  // an empty payload; real markers are pushed in right after via inject.
  useEffect(() => {
    let alive = true;
    buildMapPageHtml(JSON.stringify({ markers: [], user: null }))
      .then((page) => {
        if (alive) setHtml(page);
      })
      .catch(() => {
        // Shell build failed (never seen on device); the placeholder stays.
      });
    return () => {
      alive = false;
    };
  }, []);

  // One-shot "you are here" fix — SILENT: only if permission was already
  // granted on the capture screen. The map never nags for permission.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const perm = await Location.getForegroundPermissionsAsync();
        if (!perm.granted || !alive) return;
        const pos = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        if (!alive) return;
        userRef.current = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accM: pos.coords.accuracy ?? null,
        };
        setUserTick((t) => t + 1);
      } catch {
        // No fix — the map still works; the dot just never appears.
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Push markers (with freshly made base64 pin photos) into the page
  // whenever the collection or the user fix changes. No remount, no flash.
  useEffect(() => {
    if (entries === null) return;
    let alive = true;
    (async () => {
      const located = entries.filter(hasCoords);
      const markers = await Promise.all(
        located.map(async (e) => ({
          id: e.id,
          lat: e.latitude as number,
          lng: e.longitude as number,
          species: e.species,
          img: await getPhotoDataUri(e.photoUri),
        }))
      );
      if (!alive) return;
      const payload = JSON.stringify({ markers, user: userRef.current });
      latestDataRef.current = payload;
      // The payload goes in as a JS STRING LITERAL; the page JSON.parses it.
      webRef.current?.injectJavaScript(
        `window.__ppSetData && window.__ppSetData(${JSON.stringify(payload)}); true;`
      );
    })();
    return () => {
      alive = false;
    };
  }, [entries, userTick]);

  const pushData = (payload: string): void => {
    webRef.current?.injectJavaScript(
      `window.__ppSetData && window.__ppSetData(${JSON.stringify(payload)}); true;`
    );
  };

  const onMessage = useCallback(
    (ev: WebViewMessageEvent) => {
      let msg: PageMessage;
      try {
        msg = JSON.parse(ev.nativeEvent.data) as PageMessage;
      } catch {
        return;
      }
      if (msg.type === "ready") {
        const payload = latestDataRef.current;
        if (payload) pushData(payload);
        return;
      }
      if (msg.type === "tap" && typeof msg.id === "string") {
        const hit = (entries ?? []).find((e) => e.id === msg.id);
        if (hit) setSelected(hit);
        return;
      }
      if (msg.type === "maptap") {
        setSelected(null);
        webRef.current?.injectJavaScript(
          "window.__ppDeselect && window.__ppDeselect(); true;"
        );
        return;
      }
      if (msg.type === "tiles") {
        setTiles(msg.state === "ok" ? "ok" : "error");
      }
    },
    [entries]
  );

  const fitAll = (): void => {
    webRef.current?.injectJavaScript(
      "window.__ppFitAll && window.__ppFitAll(); true;"
    );
  };

  const closeCard = (): void => {
    setSelected(null);
    webRef.current?.injectJavaScript(
      "window.__ppDeselect && window.__ppDeselect(); true;"
    );
  };

  // Header copy mirrors the collection's milestone language.
  const totalCount = entries?.length ?? 0;
  const locatedCount = (entries ?? []).filter(hasCoords).length;
  const missingCount = totalCount - locatedCount;
  const subtitle =
    entries === null
      ? "Reading your collection…"
      : totalCount === 0
        ? "Capture a pal to pin your first spot"
        : locatedCount === 0
          ? "No pals have a saved spot yet — new captures pin themselves"
          : `${locatedCount} pal${locatedCount === 1 ? "" : "s"} pinned where you met them${
              missingCount > 0 ? ` · ${missingCount} without a spot` : ""
            }`;

  return (
    <View style={styles.screen}>
      <View style={[styles.headerBlock, { paddingTop: insets.top + 10 }]}>
        <View style={styles.headerRow}>
          <Pressable
            style={({ pressed }) => [
              styles.backBtn,
              pressed && { opacity: 0.6 },
            ]}
            onPress={() => router.navigate("/")}
            accessibilityLabel="Back to the collection"
          >
            <ArrowLeftIcon size={18} color={colors.foreground} />
          </Pressable>
          <View style={styles.headerText}>
            <Text style={styles.title}>Pet Map</Text>
            <Text style={styles.subtitle}>{subtitle}</Text>
          </View>
        </View>
        <View style={styles.chip}>
          <View style={styles.chipDot} />
          <Text style={styles.chipText}>
            Milestone 2 · real streets, real pins — OpenStreetMap
          </Text>
        </View>
      </View>

      <View style={styles.mapWrap}>
        {html ? (
          <WebView
            ref={webRef}
            source={{ html }}
            originWhitelist={["*"]}
            style={styles.map}
            onMessage={onMessage}
            scrollEnabled={false}
            bounces={false}
            overScrollMode="never"
            setSupportMultipleWindows={false}
          />
        ) : (
          <View style={styles.mapPlaceholder}>
            <MapPinIcon size={28} color={colors.muted} />
            <Text style={styles.placeholderText}>Preparing the map…</Text>
          </View>
        )}

        {tiles === "error" && (
          <View style={styles.offlineNote} pointerEvents="none">
            <Text style={styles.offlineText}>
              No internet — the streets can&apos;t load right now. Your pals
              stay pinned, and the map fills in when you&apos;re back online.
            </Text>
          </View>
        )}

        <Pressable
          style={({ pressed }) => [
            styles.fitAll,
            pressed && { opacity: 0.85 },
          ]}
          onPress={fitAll}
          accessibilityLabel="Show all pins"
        >
          <MapPinIcon size={15} color={colors.accentDeep} />
          <Text style={styles.fitAllText}>Show all</Text>
        </Pressable>
      </View>

      {/* Detail card: same facts as the collection sheet, compact for the map */}
      {selected && (
        <View style={styles.sheet}>
          <Image
            source={resolvePhotoSource(selected.photoUri)}
            style={styles.sheetPhoto}
            resizeMode="cover"
          />
          <View style={styles.sheetBody}>
            <View
              style={[
                styles.sheetPill,
                {
                  backgroundColor:
                    selected.species === "cat"
                      ? colors.tealSoft
                      : colors.accentSoft,
                },
              ]}
            >
              {selected.species === "cat" ? (
                <CatIcon size={13} color={colors.teal} />
              ) : (
                <DogIcon size={13} color={colors.accentDeep} />
              )}
              <Text
                style={[
                  styles.sheetPillText,
                  {
                    color:
                      selected.species === "cat"
                        ? colors.teal
                        : colors.accentDeep,
                  },
                ]}
              >
                {selected.species === "cat" ? "Cat" : "Dog"}
              </Text>
            </View>
            <Text style={styles.sheetWhen}>{formatWhenLong(selected.takenAt)}</Text>
            <Text style={styles.sheetWhere} numberOfLines={1}>
              Where · {formatPlace(selected) ?? "no place saved"}
            </Text>
            {selected.note ? (
              <Text style={styles.sheetNote} numberOfLines={2}>
                {selected.note}
              </Text>
            ) : null}
          </View>
          <Pressable
            style={styles.sheetClose}
            onPress={closeCard}
            accessibilityLabel="Close pet details"
          >
            <CloseIcon size={15} color={colors.muted} />
          </Pressable>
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
  headerBlock: {
    paddingHorizontal: 20,
    paddingBottom: 12,
    gap: 12,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 14,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: "center",
    justifyContent: "center",
  },
  headerText: {
    flex: 1,
  },
  title: {
    fontSize: 24,
    fontWeight: "800",
    color: colors.foreground,
  },
  subtitle: {
    fontSize: 12,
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
  mapWrap: {
    flex: 1,
    marginHorizontal: 12,
    marginBottom: 116,
    borderRadius: 22,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: "#EAE4D9",
  },
  map: {
    flex: 1,
  },
  mapPlaceholder: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  placeholderText: {
    fontSize: 13,
    fontWeight: "600",
    color: colors.muted,
  },
  offlineNote: {
    position: "absolute",
    top: 12,
    left: 12,
    right: 76,
    backgroundColor: "rgba(255,255,255,0.94)",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.accentSoft,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  offlineText: {
    fontSize: 11,
    fontWeight: "600",
    lineHeight: 16,
    color: colors.muted,
  },
  fitAll: {
    position: "absolute",
    top: 12,
    right: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
    shadowColor: colors.foreground,
    shadowOpacity: 0.08,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  fitAllText: {
    fontSize: 12,
    fontWeight: "800",
    color: colors.accentDeep,
  },
  sheet: {
    position: "absolute",
    left: 16,
    right: 16,
    bottom: 122,
    flexDirection: "row",
    gap: 12,
    backgroundColor: colors.card,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 12,
    shadowColor: colors.foreground,
    shadowOpacity: 0.14,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  sheetPhoto: {
    width: 84,
    height: 84,
    borderRadius: 14,
    backgroundColor: colors.accentSoft,
  },
  sheetBody: {
    flex: 1,
    minWidth: 0,
  },
  sheetPill: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  sheetPillText: {
    fontSize: 11,
    fontWeight: "800",
  },
  sheetWhen: {
    marginTop: 6,
    fontSize: 13,
    fontWeight: "800",
    color: colors.foreground,
    lineHeight: 18,
  },
  sheetWhere: {
    marginTop: 3,
    fontSize: 11,
    fontWeight: "700",
    color: colors.muted,
  },
  sheetNote: {
    marginTop: 3,
    fontSize: 11,
    fontWeight: "600",
    lineHeight: 16,
    color: colors.muted,
  },
  sheetClose: {
    position: "absolute",
    top: 8,
    right: 8,
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
});
