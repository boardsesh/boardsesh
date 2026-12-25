import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { COMPARE_EVENTS } from '@boardsesh/analytics';
import { mirrorGhosts, SIDES, type Side } from '@boardsesh/video-compare';
import { track } from '../../lib/analytics';
import type { ComparedVideo } from '../../lib/video-compare/comparison';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { CompareAlone } from './CompareAlone';
import { FROM_THE_START, type Opening } from './compare-deck';
import { CompareTogether, type CompareBodyProps } from './CompareTogether';
import { CompareTopBar, type CompareMenuAction } from './CompareTopBar';
import type { PlaceAlone } from './OneClimber';

export type CompareViewProps = Omit<CompareBodyProps, 'bar'> & {
  title: string;
  subtitle: string | null;
  onClose: () => void;
  /** What the screen itself adds to the menu. */
  actions: readonly CompareMenuAction[];
  /** Opens on the line-up step, for two videos that were only just picked. */
  startLiningUp?: boolean;
  /**
   * Shown while other videos are being picked. The players let go of theirs then,
   * because the picker plays videos of its own. What the climber was doing is kept
   * here, for when they come back without any.
   */
  inPlaceOfVideos?: ReactNode;
};

/** Mirrors the crop as well, so whoever was in the frame stays in it. */
const flip = ({ flipped, crop, ...video }: ComparedVideo): ComparedVideo => ({
  ...video,
  flipped: !flipped,
  crop: { ...crop, x: 1 - crop.x },
});

/** Two videos of one climb. Both at once, or one at a time on a phone that can't manage two. */
export function CompareView({
  title,
  subtitle,
  onClose,
  actions,
  startLiningUp = false,
  inPlaceOfVideos = null,
  ...body
}: CompareViewProps) {
  const { t } = useTranslation('video');
  const insets = useSafeAreaInsets();
  const [oneAtATime, setOneAtATime] = useState(false);
  const fallBack = useCallback(() => {
    track(COMPARE_EVENTS.FellBack);
    setOneAtATime(true);
  }, []);
  const start = { ...FROM_THE_START, rate: body.comparison.rate ?? 1 };
  const place = useRef<Opening>(start);
  const placeAlone = useRef<PlaceAlone>({ side: 'a', opening: start });
  const opensLiningUp = useRef(startLiningUp);
  const [visit, setVisit] = useState(0);
  const reopen = useCallback((at: Opening) => {
    place.current = at;
    setVisit((last) => last + 1);
  }, []);
  const { comparison, names, onChange } = body;
  const { moves, other, videos } = comparison;
  const menu = useMemo<CompareMenuAction[]>(() => {
    const flipLabel = (side: Side) => {
      if (other.kind === 'climber' && (side === 'a' || other.name === null)) {
        return side === 'a' ? t('compare.flipYours') : t('compare.flipTheirs');
      }
      return t('compare.flip', { name: names[side] });
    };
    const flips = SIDES.map((side) => ({
      label: flipLabel(side),
      systemIcon: 'arrow.left.and.right.righttriangle.left.righttriangle.right',
      selected: videos[side].flipped,
      onSelect: () =>
        onChange({
          videos: { [side]: flip(videos[side]) },
          moves: side === 'b' ? mirrorGhosts(moves) : moves,
        }),
    }));
    return [...flips, ...actions];
  }, [t, names, other, videos, moves, onChange, actions]);
  const bar = <CompareTopBar title={title} subtitle={subtitle} menu={menu} onClose={onClose} />;
  if (inPlaceOfVideos) {
    return inPlaceOfVideos;
  }
  return (
    <View style={[styles.page, { paddingTop: insets.top, paddingBottom: Math.max(insets.bottom, spacing[2]) }]}>
      {oneAtATime ? (
        <CompareAlone {...body} bar={bar} place={placeAlone} />
      ) : (
        <CompareTogether
          key={visit}
          {...body}
          bar={bar}
          place={place}
          onFailed={fallBack}
          onLost={reopen}
          opensLiningUp={opensLiningUp}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({ page: { flex: 1, backgroundColor: storyColors.ground } });
