import { useCallback, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { COMPARE_EVENTS } from '@boardsesh/analytics';
import { mirrorGhosts, SIDES, type Side } from '@boardsesh/video-compare';
import { canSaveVideo, isPairExportAvailable } from '../../../modules/video-cut/src/pair';
import { track } from '../../lib/analytics';
import type { ComparedVideo } from '../../lib/video-compare/comparison';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { CompareAlone } from './CompareAlone';
import { FROM_THE_START, type Opening } from './compare-deck';
import { CompareShareButton } from './CompareShareButton';
import { CompareTogether, type CompareBodyProps, type ShownPair } from './CompareTogether';
import { CompareTopBar, type CompareMenuAction } from './CompareTopBar';
import type { PlaceAlone } from './OneClimber';
import { SharingPage } from './SharingPage';
import { useShareComparison } from './use-share-comparison';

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

/** How strongly a ghost shows at first. */
const HALF = 0.5;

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
  const { comparison, sources, names, onChange } = body;
  // Kept here, because the players are gone while a video is made of what they showed.
  const fade = useSharedValue(HALF);
  const shown = useRef<ShownPair | null>(null);
  const sharing = useShareComparison({ comparison, sources, names, title, subtitle, shown, fade });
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
  const { making, pick } = sharing;
  const share = useCallback<ComponentProps<typeof CompareShareButton>['onPick']>(
    (destination, handle) => void pick(destination, handle),
    [pick],
  );
  const bar = (
    <CompareTopBar
      title={title}
      subtitle={subtitle}
      menu={menu}
      share={
        isPairExportAvailable() && !oneAtATime ? (
          <CompareShareButton comparison={comparison} canSave={canSaveVideo()} onPick={share} />
        ) : undefined
      }
      onClose={onClose}
    />
  );
  if (inPlaceOfVideos) {
    return inPlaceOfVideos;
  }
  if (making) {
    return (
      <SharingPage
        title={title}
        subtitle={subtitle}
        making={making}
        percent={sharing.percent}
        onStanding={sharing.onStanding}
        onCancel={sharing.stop}
        onClose={onClose}
      />
    );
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
          fade={fade}
          shown={shown}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({ page: { flex: 1, backgroundColor: storyColors.ground } });
