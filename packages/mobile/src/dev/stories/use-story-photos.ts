import { useEffect, useState } from 'react';
import { Asset } from 'expo-asset';

/**
 * Real photos for a story's climber pictures: the owner-supplied spray wall
 * photographs the spray stories already use (`dev/fixtures/spray`), so no faces
 * and nothing generated. Copied to the device first, so the screen mounts on
 * local files that load in a frame rather than the monograms under them. Null until then;
 * a failure goes to `onError` so the capture fails rather than shows monograms.
 */
const STORY_PHOTO_MODULES = [
  require('../fixtures/spray/spray-cherry.jpg'),
  require('../fixtures/spray/spray-bowlo.jpg'),
  require('../fixtures/spray/spray-liz.jpg'),
] as const;

export function useStoryPhotos(onError?: (error: unknown) => void): readonly string[] | null {
  const [photos, setPhotos] = useState<readonly string[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    Promise.all(
      STORY_PHOTO_MODULES.map(async (module: number) => {
        const asset = Asset.fromModule(module);
        await asset.downloadAsync();
        return asset.localUri ?? asset.uri;
      }),
    ).then(
      (loaded) => {
        if (!cancelled) {
          setPhotos(loaded);
        }
      },
      (error: unknown) => {
        if (!cancelled) {
          onError?.(error);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [onError]);
  return photos;
}
