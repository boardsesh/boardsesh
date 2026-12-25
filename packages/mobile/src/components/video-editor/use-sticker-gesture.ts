import { useMemo } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import { runOnJS, useSharedValue, type SharedValue } from 'react-native-reanimated';
import type { StickerPlace } from '@boardsesh/video-edit';
import { NO_TOUCH } from '../video-compare/place-ghost';
import type { Size } from '../video-compare/stage-layout';
import {
  grabAt,
  pulled,
  stickerAfter,
  type LaidSticker,
  type StickerGrab,
  type StickerSizes,
} from './sticker-geometry';

/** Further than this and a tap was a drag. */
const TAP_REACH = 10;
const NOWHERE = { x: 0, y: 0 };
const AT_REST: StickerPlace = { x: 0.5, y: 0.5, scale: 1, turn: 0 };

type StickerGesture = {
  frame: Size;
  /** Where every sticker is, ahead of the next drawing. Only this moves while fingers do. */
  laid: SharedValue<readonly LaidSticker[]>;
  sizes: SharedValue<StickerSizes>;
  chosen: SharedValue<string | null>;
  playhead: SharedValue<number>;
  /** The board that fills the frame until the video starts, or null. Nothing under it can be touched then. */
  card: { id: string; untilMs: number } | null;
  /** Told once when fingers start to move a sticker, and once with where they left it. */
  onGrab: (id: string) => void;
  onPlace: (id: string, place: StickerPlace) => void;
  /** With the sticker that was tapped, or null for the video. */
  onTap: (id: string | null) => void;
};

/**
 * All fingers on the video. One finger moves the sticker under it, or pulls the corner of the chosen
 * one. Two make it bigger and turn it. Everything until the fingers leave stays off the JS thread.
 */
export function useStickerGesture({
  frame,
  laid,
  sizes,
  chosen,
  playhead,
  card,
  onGrab,
  onPlace,
  onTap,
}: StickerGesture) {
  const grab = useSharedValue<StickerGrab | null>(null);
  const start = useSharedValue(AT_REST);
  const touch = useSharedValue(NO_TOUCH);
  /** Where the first finger came down, how far it went, and how much of that was before two fingers took over. */
  const from = useSharedValue(NOWHERE);
  const went = useSharedValue(NOWHERE);
  const before = useSharedValue(NOWHERE);
  const hasMoved = useSharedValue(false);
  return useMemo(() => {
    const placeOf = (id: string) => {
      'worklet';
      return laid.value.find((sticker) => sticker.id === id)?.place;
    };
    const isCardUp = () => {
      'worklet';
      return card !== null && playhead.value < card.untilMs;
    };
    const hold = (found: StickerGrab | null) => {
      'worklet';
      const place = found ? placeOf(found.id) : undefined;
      grab.value = place ? found : null;
      start.value = place ?? AT_REST;
      touch.value = NO_TOUCH;
      hasMoved.value = false;
    };
    const change = (part: Partial<typeof NO_TOUCH>) => {
      'worklet';
      const held = grab.value;
      if (!held) {
        return;
      }
      if (!hasMoved.value) {
        hasMoved.value = true;
        chosen.value = held.id;
        runOnJS(onGrab)(held.id);
      }
      touch.value = { ...touch.value, ...part };
      const place = stickerAfter(frame, start.value, touch.value);
      laid.value = laid.value.map((sticker) => (sticker.id === held.id ? { id: held.id, place } : sticker));
    };
    const letGo = () => {
      'worklet';
      const held = grab.value;
      const place = held ? placeOf(held.id) : undefined;
      if (held && place && hasMoved.value) {
        runOnJS(onPlace)(held.id, place);
      }
      grab.value = null;
      hasMoved.value = false;
    };
    // Two fingers often land around a small sticker instead of on it. Then they mean the chosen one.
    const beginAround = (x: number, y: number) => {
      'worklet';
      if (isCardUp()) {
        return;
      }
      const held = grab.value;
      const id = held?.id ?? chosen.value;
      if (id !== null && (!held || held.isCorner)) {
        const hadMoved = hasMoved.value;
        hold({ id, isCorner: false });
        hasMoved.value = hadMoved;
        // What the first finger did until now is in the place already.
        before.value = went.value;
      }
      const { moved, focus } = touch.value;
      change({ focus: focus ?? { x: x - moved.x, y: y - moved.y } });
    };
    // Every touch begins the pan and ends it, also the first finger of a pinch.
    const pan = Gesture.Pan()
      .averageTouches(true)
      .onBegin(({ x, y }) => {
        from.value = { x, y };
        went.value = NOWHERE;
        before.value = NOWHERE;
        hold(isCardUp() ? null : grabAt(frame, laid.value, sizes.value, chosen.value, { x, y }));
      })
      .onUpdate(({ x, y, translationX, translationY }) => {
        went.value = { x: translationX, y: translationY };
        if (grab.value?.isCorner) {
          change(pulled(frame, start.value, from.value, { x, y }));
        } else {
          change({ moved: { x: translationX - before.value.x, y: translationY - before.value.y } });
        }
      })
      .onFinalize(letGo);
    const pinch = Gesture.Pinch()
      .onStart(({ focalX, focalY }) => beginAround(focalX, focalY))
      .onUpdate(({ scale }) => change({ pinch: scale }));
    const turn = Gesture.Rotation()
      .onStart(({ anchorX, anchorY }) => beginAround(anchorX, anchorY))
      .onUpdate(({ rotation }) => change({ turned: (rotation * 180) / Math.PI }));
    const tap = Gesture.Tap()
      .maxDistance(TAP_REACH)
      .onEnd(({ x, y }) => {
        if (card && isCardUp()) {
          runOnJS(onTap)(card.id);
          return;
        }
        const found = grabAt(frame, laid.value, sizes.value, chosen.value, { x, y });
        runOnJS(onTap)(found?.id ?? null);
      });
    return Gesture.Simultaneous(pan, pinch, turn, tap);
  }, [
    frame,
    laid,
    sizes,
    chosen,
    playhead,
    card,
    onGrab,
    onPlace,
    onTap,
    grab,
    start,
    touch,
    from,
    went,
    before,
    hasMoved,
  ]);
}
