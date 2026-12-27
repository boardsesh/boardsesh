import { AccessibilityInfo, type AccessibilityActionEvent } from 'react-native';
import { useTranslation } from 'react-i18next';
import { rowAccessibilityActionsWith } from '../../lib/row-accessibility-actions';
import type { VideoCrop } from '../../lib/video-compare/comparison';
import { fillFrame, type Size } from '../video-compare/stage-layout';
import { toLayout } from './crop-layout';

/** One step, as a share of the frame, and one step closer or wider. */
const MOVE = 0.1;
const ZOOM = 1.1;
/** Closer to an edge than this is at the edge. */
const AT_THE_EDGE = 0.5;

type CropActions = {
  frame: Size;
  aspect: number;
  crop: VideoCrop;
  mostZoom: number;
  /** False where there is nothing to crop. Playing is all there is then. */
  canCrop: boolean;
  isWhole: boolean;
  /** Null where the video always fills its frame. */
  setWhole: ((isWhole: boolean) => void) | null;
  /** Moves the video by this many points of the frame and zooms it. Answers with the crop it has after that. */
  step: (moved: { x: number; y: number }, zoom: number) => VideoCrop;
  /** Null while there is no video to play. */
  play: (() => void) | null;
};

/**
 * Everything that fingers do with the picture, for people who can't drag or pinch: VoiceOver and TalkBack have it
 * under Actions, Switch Control and Switch Access in their menu, and Full Keyboard Access under Tab+Z. Only what
 * would do something is in there.
 */
export function useCropActions({ frame, aspect, crop, mostZoom, canCrop, isWhole, setWhole, step, play }: CropActions) {
  const { t } = useTranslation('video');
  const video = fillFrame(frame, aspect, crop);
  const say = (words: string) => AccessibilityInfo.announceForAccessibility(words);
  const inPercent = (share: number) => Math.round(share * 100);
  const sayZoom = (zoom: number) => say(t('compare.fadeValue', { percent: inPercent(zoom) }));
  const across = (x: number) => () =>
    say(t('crop.across', { percent: inPercent(toLayout(aspect, step({ x, y: 0 }, 1)).focusX) }));
  const down = (y: number) => () =>
    say(t('crop.down', { percent: inPercent(toLayout(aspect, step({ x: 0, y }, 1)).focusY) }));
  const zoomBy = (zoom: number) => () => sayZoom(step({ x: 0, y: 0 }, zoom).zoom);
  const showWhole = (next: boolean) => () => {
    setWhole?.(next);
    if (next) {
      say(t('editor.allShows'));
    } else {
      sayZoom(crop.zoom);
    }
  };

  const [width, height] = [frame.width * MOVE, frame.height * MOVE];
  const moves = canCrop && !isWhole;
  const wider = crop.zoom > 1 ? zoomBy(1 / ZOOM) : setWhole && showWhole(true);
  const closer = isWhole ? setWhole && showWhole(false) : crop.zoom < mostZoom && zoomBy(ZOOM);
  const actions = [
    {
      name: 'left',
      label: t('editor.focus.left'),
      run: moves && -video.left > AT_THE_EDGE && across(width),
    },
    {
      name: 'right',
      label: t('editor.focus.right'),
      run: moves && video.width + video.left - frame.width > AT_THE_EDGE && across(-width),
    },
    { name: 'up', label: t('editor.focus.up'), run: moves && -video.top > AT_THE_EDGE && down(height) },
    {
      name: 'down',
      label: t('editor.focus.down'),
      run: moves && video.height + video.top - frame.height > AT_THE_EDGE && down(-height),
    },
    { name: 'closer', label: t('crop.closer'), run: canCrop && closer },
    { name: 'wider', label: t('crop.wider'), run: moves && wider },
  ].flatMap(({ name, label, run }) => (run ? [{ name, label, run }] : []));
  const named = actions.map(({ name, label }) => ({ name, label }));
  return {
    accessibilityActions: play ? rowAccessibilityActionsWith(...named) : named,
    onAccessibilityAction: ({ nativeEvent: { actionName } }: AccessibilityActionEvent) =>
      actionName === 'activate' ? play?.() : actions.find(({ name }) => name === actionName)?.run(),
    onAccessibilityTap: play ?? undefined,
    accessibilityValue: {
      text: isWhole ? t('editor.allShows') : t('compare.fadeValue', { percent: inPercent(crop.zoom) }),
    },
  };
}
