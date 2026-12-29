import { memo, useEffect, useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';
import { PostHogMaskView } from 'posthog-react-native';
import { useTranslation } from 'react-i18next';
import {
  cardOf,
  DESIGN_FRAME,
  layoutOf,
  placeVideo,
  stickersOf,
  type StickerPlace,
  type VideoEdit,
} from '@boardsesh/video-edit';
import { ACTIVATE_ACCESSIBILITY_ACTIONS } from '../../lib/row-accessibility-actions';
import { cardCorners } from '../../theme/tokens';
import type { GhostNudge } from '../video-compare/place-ghost';
import { fitInside, type Rect } from '../video-compare/stage-layout';
import { useStageSize } from '../video-compare/use-stage-size';
import type { StickerClimb } from './sticker-climb';
import type { LaidSticker, StickerSizes } from './sticker-geometry';
import { PlacedCard } from './PlacedCard';
import { PlacedSticker, type StickerSightings, type StickerStage } from './PlacedSticker';
import { StageProgress } from './StageProgress';
import { StickerOutline } from './StickerOutline';
import { useStickerGesture } from './use-sticker-gesture';

export type StageActions = {
  /** Null is no sticker at all. */
  choose: (id: string | null) => void;
  grab: (id: string) => void;
  place: (id: string, place: StickerPlace) => void;
  nudge: (id: string, nudge: GhostNudge) => ReturnType<typeof stickersOf>[number] | null;
  /** A tap, on a sticker or on the video. */
  tap: (id: string | null) => void;
};

type EditorStageProps = {
  edit: VideoEdit;
  /** Width over height of the clip. */
  aspect: number;
  climb: StickerClimb;
  playhead: SharedValue<number>;
  isPlaying: boolean;
  chosen: string | null;
  actions: StageActions;
  /** The video itself, filling whatever it is put in. */
  video: ReactNode;
  /** Over what shows of it: that it isn't there yet, or can't be played. */
  notice?: ReactNode;
  /** A tap does this too. Nothing else on the page plays it, so a screen reader gets a button on the video. */
  onPlay: () => void;
  /** The line that says how far it has played. Not on a page with a progress of its own. */
  hasProgress?: boolean;
} & StickerSightings;

/** The copy for Instagram as it will be: upright, with the video in it and the stickers on it. */
export const EditorStage = memo(function EditorStage(props: EditorStageProps) {
  const { stage: room, measure } = useStageSize();
  const frame = useMemo(() => (room ? fitInside(room, DESIGN_FRAME.width / DESIGN_FRAME.height) : null), [room]);
  return (
    <View style={styles.room} onLayout={measure}>
      {frame && frame.width > 0 ? <Stage {...props} frame={frame} /> : null}
    </View>
  );
});

function Stage({
  frame,
  edit,
  aspect,
  climb,
  playhead,
  isPlaying,
  chosen,
  actions,
  video,
  notice,
  onPlay,
  onStickerShown,
  onStickerFailed,
  hasProgress = true,
}: EditorStageProps & { frame: Rect }) {
  const { t } = useTranslation('video');
  const cardId = cardOf(edit)?.id ?? null;
  const cardMs = cardOf(edit)?.ms ?? 0;
  const { startMs } = edit.trim;
  /** The ones on the video. The board before it has a place of its own. */
  const stickers = useMemo(() => stickersOf(edit).filter(({ id }) => id !== cardId), [edit, cardId]);
  const card = useMemo(() => (cardId === null ? null : { id: cardId, untilMs: startMs }), [cardId, startMs]);

  // The fingers write these, and the edit follows once they are gone.
  const laid = useSharedValue<readonly LaidSticker[]>(toLaid(stickers));
  const sizes = useSharedValue<StickerSizes>({});
  const chosenNow = useSharedValue(chosen);
  useEffect(() => {
    laid.value = toLaid(stickers);
  }, [laid, stickers]);
  useEffect(() => {
    chosenNow.value = chosen;
  }, [chosenNow, chosen]);

  const { grab, place, tap, choose, nudge } = actions;
  const stage = useMemo<StickerStage>(
    () => ({ frame, laid, sizes, chosen: chosenNow, playhead }),
    [frame, laid, sizes, chosenNow, playhead],
  );
  const gesture = useStickerGesture({
    frame,
    laid,
    sizes,
    chosen: chosenNow,
    playhead,
    card,
    onGrab: grab,
    onPlace: place,
    onTap: tap,
  });
  const inFrame = placeVideo(frame, aspect, layoutOf(edit, aspect));
  const picked = stickers.find(({ id }) => id === chosen);
  return (
    <GestureDetector gesture={gesture}>
      <View style={[styles.frame, frame]} testID="editor-stage">
        <PostHogMaskView style={styles.shot}>
          <View style={[styles.video, inFrame]} pointerEvents="none">
            {video}
          </View>
          {notice}
          <View
            style={styles.play}
            accessible
            accessibilityRole="button"
            accessibilityLabel={isPlaying ? t('compare.pause') : t('compare.play')}
            accessibilityActions={ACTIVATE_ACCESSIBILITY_ACTIONS}
            onAccessibilityAction={onPlay}
            onAccessibilityTap={onPlay}
            testID="stage-play"
          />
          {stickers.map((sticker) => (
            <PlacedSticker
              key={sticker.id}
              sticker={sticker}
              climb={climb}
              stage={stage}
              trim={edit.trim}
              isPlaying={isPlaying}
              isChosen={sticker.id === chosen}
              onChoose={choose}
              onNudge={nudge}
              onStickerShown={onStickerShown}
              onStickerFailed={onStickerFailed}
            />
          ))}
          {card ? (
            <PlacedCard
              id={card.id}
              ms={cardMs}
              climb={climb}
              frame={frame}
              playhead={playhead}
              startMs={startMs}
              isChosen={card.id === chosen}
              onChoose={choose}
              onStickerShown={onStickerShown}
              onStickerFailed={onStickerFailed}
            />
          ) : null}
          {hasProgress ? (
            <StageProgress playhead={playhead} startMs={startMs - cardMs} endMs={edit.trim.endMs} />
          ) : null}
        </PostHogMaskView>
        {picked ? <StickerOutline id={picked.id} place={picked.content.place} stage={stage} /> : null}
      </View>
    </GestureDetector>
  );
}

const toLaid = (stickers: ReturnType<typeof stickersOf>): readonly LaidSticker[] =>
  stickers.map(({ id, content: { place } }) => ({ id, place }));

const styles = StyleSheet.create({
  room: { flex: 1 },
  // A place on the video is the same in every language.
  frame: { position: 'absolute', direction: 'ltr' },
  shot: { ...cardCorners, width: '100%', height: '100%', overflow: 'hidden', backgroundColor: '#000000' },
  video: { position: 'absolute' },
  play: { ...StyleSheet.absoluteFill, pointerEvents: 'none' },
});
