/**
 * Pin thumbnails for the Pet Map (Milestone 2).
 *
 * The map's photo pins are rendered INSIDE the WebView as circular profile
 * images, so every photo must become a `data:image/jpeg;base64,...` URI.
 * Full camera photos are far too big to inline (hundreds of KB each), so
 * each photo is resized to 112 px with expo-image-manipulator first — the
 * same API the capture pipeline already uses. Results are cached per
 * photo_uri for the whole session (the collection is small; the cache keeps
 * refocus-reloads instant).
 */
import { Asset } from "expo-asset";
import { manipulateAsync } from "expo-image-manipulator";

import { resolvePhotoSource } from "./seedPhotos";

const PIN_SIZE = 112;

const cache = new Map<string, Promise<string | null>>();

/** Bundled seed photos need their local file uri before manipulation. */
async function sourceToUri(photoUri: string): Promise<string> {
  const source = resolvePhotoSource(photoUri);
  if (typeof source === "number") {
    const asset = Asset.fromModule(source);
    if (!asset.downloaded) await asset.downloadAsync();
    if (!asset.localUri) throw new Error("seed photo unavailable");
    return asset.localUri;
  }
  if (source && typeof source === "object" && "uri" in source && source.uri) {
    return source.uri;
  }
  throw new Error("unsupported photo source");
}

async function makeDataUri(photoUri: string): Promise<string | null> {
  try {
    const uri = await sourceToUri(photoUri);
    const small = await manipulateAsync(
      uri,
      [{ resize: { width: PIN_SIZE } }],
      { compress: 0.55, base64: true }
    );
    return small.base64
      ? `data:image/jpeg;base64,${small.base64}`
      : null;
  } catch {
    // A photo the pin pipeline can't read must never break the map —
    // the page renders the paw fallback pin when img is null.
    return null;
  }
}

/** Cached 112 px base64 thumbnail for a photo_uri (null on failure). */
export function getPhotoDataUri(photoUri: string): Promise<string | null> {
  let pending = cache.get(photoUri);
  if (!pending) {
    pending = makeDataUri(photoUri);
    cache.set(photoUri, pending);
  }
  return pending;
}
