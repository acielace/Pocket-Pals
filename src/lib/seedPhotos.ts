import type { ImageSourcePropType } from "react-native";

/**
 * The 4 bundled test photos, used while the camera (Step 3) is not wired yet.
 *
 * Keys are special "seed:..." URIs stored in the database's photo_uri column.
 * Metro (the bundler) turns each require() into a number pointing at the
 * image baked into the app bundle — so they work fully offline.
 */
const SEED_PHOTOS: Record<string, ImageSourcePropType> = {
  "seed:cat-1": require("../../assets/test-photos/cat-1.png"),
  "seed:cat-2": require("../../assets/test-photos/cat-2.png"),
  "seed:dog-1": require("../../assets/test-photos/dog-1.png"),
  "seed:dog-2": require("../../assets/test-photos/dog-2.png"),
};

/**
 * Turns a photo_uri from the database into something <Image> can render.
 * - "seed:cat-1"  -> the bundled test image (a number from require())
 * - "file://..."  -> a real photo captured later (Step 3 onward)
 */
export function resolvePhotoSource(uri: string): ImageSourcePropType {
  return SEED_PHOTOS[uri] ?? { uri };
}
