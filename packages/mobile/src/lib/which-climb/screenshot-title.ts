import type { titleReader } from './title-reader';

type Reader = NonNullable<ReturnType<typeof titleReader>>;

// iOS can preserve the input extension, including for raw photos.
const pickerFilename = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.[a-z0-9]+$/i;

// Only the single export made by this picker. Never touch the source
// photo, library identifiers, or another file that happens to be in cache.
async function releaseExport(uri: string) {
  try {
    const { File, Paths, Directory } = await import('expo-file-system');
    const file = new File(uri);
    if (pickerFilename.test(file.name) && file.parentDirectory.uri === new Directory(Paths.cache, 'ImagePicker').uri) {
      file.delete();
    }
  } catch {
    // A cache eviction or cleanup failure must not discard a valid suggestion.
  }
}

export async function pickWords(read: Reader, current: () => boolean) {
  const { launchImageLibraryAsync } = await import('expo-image-picker');
  if (!current()) {
    return null;
  }
  const choice = await launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
  if (choice.canceled) {
    return null;
  }
  const uri = choice.assets[0]?.uri;
  if (!uri?.startsWith('file:///')) {
    return [];
  }
  try {
    if (!current()) {
      return null;
    }
    const { ImageManipulator } = await import('expo-image-manipulator');
    const context = ImageManipulator.manipulate(uri, { maxWidth: 1280, maxHeight: 1280 });
    try {
      const image = await context.renderAsync();
      try {
        return current() ? await read(image) : null;
      } finally {
        image.release();
      }
    } finally {
      context.release();
    }
  } finally {
    await releaseExport(uri);
  }
}
