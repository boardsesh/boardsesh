import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { AppState, StyleSheet, View, type LayoutChangeEvent, type ViewInstance } from 'react-native';
import { DESIGN_FRAME, stickersOf, type Sticker, type VideoEdit } from '@boardsesh/video-edit';
import type { StandingSticker, WaitForStickers } from '../../lib/video-edit/draw-clip';
import type { StickerClimb } from './sticker-climb';
import { StickerArt } from './StickerArt';

/** The board draws from what is on the phone, so longer than this and it isn't coming. */
const READY_WITHIN_MS = 10_000;

type Standing = { stickers: Map<string, StandingSticker>; shown: Set<string>; hasFailed: boolean };
const nothingYet = (): Standing => ({ stickers: new Map(), shown: new Set(), hasFailed: false });

/**
 * The stickers of a video at their own size, beside the screen, for the exporter to take a picture of.
 * They are drawn by the same component as in the editor. Render `sheet`, then wait for all of them.
 */
export function useStickerSheet(
  edit: Pick<VideoEdit, 'layers'>,
  climb: StickerClimb,
): { sheet: ReactNode; waitForStickers: WaitForStickers } {
  const stickers = useMemo(() => stickersOf(edit), [edit]);
  /** A picture that did not load is asked for again by starting over. */
  const [round, setRound] = useState(0);
  const standing = useRef(nothingYet());
  const waiting = useRef<(() => void) | null>(null);

  const onLaid = useCallback((id: string, sticker: StandingSticker) => {
    standing.current.stickers.set(id, sticker);
    waiting.current?.();
  }, []);
  const onShown = useCallback((id: string) => {
    standing.current.shown.add(id);
    waiting.current?.();
  }, []);
  const onFailed = useCallback(() => {
    standing.current.hasFailed = true;
    waiting.current?.();
  }, []);
  const startOver = useCallback(() => {
    standing.current = nothingYet();
    setRound((before) => before + 1);
  }, []);
  useEffect(() => {
    // The board lets go of its pictures there, and says so to nobody. New stickers have to load them again,
    // and a picture that is asked for of an old one fails, because that one is gone.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        startOver();
      }
    });
    return () => subscription.remove();
  }, [startOver]);

  const waitForStickers = useCallback<WaitForStickers>(
    (signal) => {
      if (standing.current.hasFailed) {
        startOver();
      }
      return new Promise((resolve, reject) => {
        const settle = (finish: () => void) => {
          clearTimeout(timer);
          signal.removeEventListener('abort', stop);
          waiting.current = null;
          finish();
        };
        const stop = () => settle(() => reject(new Error('The video is not wanted any more')));
        const look = () => {
          const { stickers: laid, shown, hasFailed } = standing.current;
          if (hasFailed) {
            settle(() => reject(new Error('A sticker did not get ready')));
          } else if (stickers.every(({ id }) => laid.has(id) && shown.has(id))) {
            settle(() => resolve(Object.fromEntries(laid)));
          }
        };
        const timer = setTimeout(onFailed, READY_WITHIN_MS);
        signal.addEventListener('abort', stop);
        waiting.current = look;
        look();
      });
    },
    [stickers, onFailed, startOver],
  );
  const sheet = (
    <View
      style={styles.sheet}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="sticker-sheet"
    >
      {stickers.map((sticker) => (
        <SheetSticker
          key={`${round} ${sticker.id}`}
          sticker={sticker}
          climb={climb}
          onLaid={onLaid}
          onShown={onShown}
          onFailed={onFailed}
        />
      ))}
    </View>
  );
  return { sheet, waitForStickers };
}

type SheetStickerProps = {
  sticker: Sticker;
  climb: StickerClimb;
  onLaid: (id: string, sticker: StandingSticker) => void;
  onShown: (id: string) => void;
  onFailed: () => void;
};

const SheetSticker = memo(function SheetSticker({ sticker, climb, onLaid, onShown, onFailed }: SheetStickerProps) {
  const { id } = sticker;
  const view: RefObject<ViewInstance | null> = useRef(null);
  const measure = useCallback(
    ({ nativeEvent }: LayoutChangeEvent) => {
      const { width, height } = nativeEvent.layout;
      if (width > 0 && height > 0) {
        onLaid(id, { view, width, height });
      }
    },
    [id, onLaid],
  );
  const show = useCallback(() => onShown(id), [id, onShown]);
  return (
    // Android would leave out a view that draws nothing itself, and then there is nothing to take a picture of.
    <View ref={view} collapsable={false} onLayout={measure} style={styles.sticker}>
      <StickerArt sticker={sticker} climb={climb} onShown={show} onFailed={onFailed} />
    </View>
  );
});

const styles = StyleSheet.create({
  // On the screen for the phone, so its pictures load, and out of sight for the climber.
  sheet: { position: 'absolute', left: -10_000, top: 0, width: DESIGN_FRAME.width, height: DESIGN_FRAME.height },
  sticker: { position: 'absolute', left: 0, top: 0 },
});
