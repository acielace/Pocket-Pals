/**
 * Photo store — where captured encounter photos live permanently.
 *
 * takePictureAsync saves into the app's cache folder, which Android may wipe
 * when the device needs space. Before we record an entry we therefore move
 * the photo into our own folder inside the app's document directory, named
 * after the entry's id.
 */
import * as FileSystem from "expo-file-system/legacy";

const PHOTOS_DIR = `${FileSystem.documentDirectory}pocket-pals/`;

/** Move a fresh camera photo into permanent storage. Returns the new file uri. */
export async function savePhoto(tempUri: string, entryId: string): Promise<string> {
  await FileSystem.makeDirectoryAsync(PHOTOS_DIR, { intermediates: true }).catch(
    () => {}
  );
  const destination = `${PHOTOS_DIR}${entryId}.jpg`;
  try {
    await FileSystem.moveAsync({ from: tempUri, to: destination });
  } catch {
    // Some devices cannot move between folders — fall back to copy + delete.
    await FileSystem.copyAsync({ from: tempUri, to: destination });
    await FileSystem.deleteAsync(tempUri, { idempotent: true }).catch(() => {});
  }
  return destination;
}

/** Delete a photo we no longer need (e.g. after a "retake"). */
export async function deletePhoto(uri: string): Promise<void> {
  if (!uri.startsWith(FileSystem.documentDirectory ?? "")) return;
  await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
}
