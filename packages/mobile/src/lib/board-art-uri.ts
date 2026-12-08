import { Platform } from 'react-native';

/**
 * The `file://` URI expo-image must be given for a board-art path from
 * `background-image-cache` (or a renderer overlay path).
 *
 * Those paths are the asset's `localUri` with only the scheme cut off
 * (`toFilesystemPath`), so they keep its percent-encoding. On a phone running an
 * OTA update, expo-updates serves every asset from
 * `Library/Application Support/.expo-internal/`, and the space arrives as `%20`.
 * Handed over bare, iOS reads the string as a literal path
 * (`URL(fileURLWithPath:)`), looks for a folder named `Application%20Support`
 * and draws nothing. Putting the scheme back makes it a URI again, so the `%20`
 * decodes. Debug builds load assets from Metro into a cache folder with no space
 * in its name, which is why only installed builds showed the blank.
 *
 * On web the path is already a URL (absolute or root-relative), and a value
 * that already has a scheme is returned as is.
 */
export function backgroundImageUri(path: string): string {
  if (Platform.OS === 'web' || path.includes('://')) return path;
  return `file://${path}`;
}
