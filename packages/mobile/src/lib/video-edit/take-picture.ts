import type { RefObject } from 'react';
import type { ViewInstance } from 'react-native';
import { runOnJS, runOnUI } from 'react-native-reanimated';
import { snapshotView, VideoCutError, type ViewSnapshot } from '../../../modules/video-cut/src';

/** A phone in the background draws nothing at all. */
const DRAWN_WITHIN_MS = 5_000;

/**
 * Resolves once the phone itself has put up and laid out whatever React had laid out before this was called.
 *
 * `onLayout` and `onTextLayout` can't say that: they come from React Native's own sums, before a view exists. On iOS a
 * text only learns how wide it is in the phone's next layout pass. A picture taken before that has the words at the
 * left, and as small as they go. Frames of `requestAnimationFrame` don't help, because JS counts those on its own
 * thread while the main one is still busy.
 *
 * So this counts them on the main thread, where it stands in line behind the views. The first can come before the
 * layout pass, the second can't. Rejects rather than let through what may not be ready.
 */
function waitUntilDrawn(): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new VideoCutError('ERR_SNAPSHOT', 'The view was not drawn in time')),
      DRAWN_WITHIN_MS,
    );
    const drawn = () => {
      clearTimeout(timer);
      resolve();
    };
    runOnUI(() => {
      'worklet';
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          runOnJS(drawn)();
        });
      });
    })();
  });
}

/**
 * A PNG of one view, this many pixels wide. The caller deletes it, and calls this no sooner than the view's `onLayout`.
 * It waits by itself until the phone has drawn the view.
 */
export async function takePicture(view: RefObject<ViewInstance | null>, width: number): Promise<ViewSnapshot> {
  await waitUntilDrawn();
  return snapshotView(view, { width });
}
