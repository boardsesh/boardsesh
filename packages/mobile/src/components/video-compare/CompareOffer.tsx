import { memo, useCallback, useMemo } from 'react';
import { Platform, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useLogbook } from '@boardsesh/board-react';
import { parseTickTime } from '@boardsesh/profile-stats';
import type { BoardName, Climb } from '@boardsesh/shared-schema';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { useKeptHeight } from '../../hooks/use-kept-height';
import { nowMs } from '../../lib/clock';
import type { BoardConfig } from '../../providers/drawer-host-provider';
import { useTheme } from '../../providers/theme-provider';
import { useSetting } from '../../settings';
import { CardActionRow, type CardAction } from '../CardActionRow';
import { Text } from '../Text';
import { useGettingWords } from '../video-post/use-getting-words';
import { videoPostTarget } from '../video-post/video-post-target';
import { useVideoPosting, type VideoPosting } from '../video-post/video-posting';
import { openCompare } from './open-compare';
import { trackOpened } from './track-opened';
import { useCompareTries } from './use-compare-tries';
import { useCompareTriesOn } from './use-compare-tries-on';
import { useComparisons } from './use-comparisons';

/** Videos are compared soon after climbing. Past this the row would only be in the way. */
export const OFFERED_FOR_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

type CompareOfferProps = Omit<BoardConfig, 'boardName'> & {
  climb: Climb;
  boardName: BoardName;
  isMirrored: boolean;
  /** The room around the row. */
  style: StyleProp<ViewStyle>;
};

/**
 * The Logbook card's last row: compare two tries on this climb, and for whoever
 * can post a video here, add one. There for a week after a log here, and for as
 * long as a pair of videos is on the phone.
 */
export const CompareOffer = memo(function CompareOffer(props: CompareOfferProps) {
  const on = useCompareTriesOn() === true;
  const posting = useVideoPosting();
  const [wanted] = useSetting('logbookCompareOfferShown');
  if (!(on || posting) || !wanted) {
    return null;
  }
  // Videos picked for one climb must not open over the next one without asking.
  return <Offer key={`${props.boardName}:${props.climb.uuid}`} {...props} compares={on} posting={posting} />;
});

type OfferProps = CompareOfferProps & { compares: boolean; posting: VideoPosting | null };

function Offer({
  climb,
  boardName,
  layoutId,
  sizeId,
  setIds,
  angle,
  isMirrored,
  style,
  compares,
  posting,
}: OfferProps) {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  const { userId } = useStoredUserId(true);
  const { uuid, name, difficulty } = climb;
  const comparisons = useComparisons(userId);
  // One with a reel opens from that reel. Here it would take the place of picking two tries.
  const last = compares
    ? comparisons?.find(
        ({ comparison: { climb: compared, other }, playable }) =>
          playable && other.kind === 'try' && compared.uuid === uuid && compared.boardName === boardName,
      )?.comparison
    : undefined;
  const lately = useLoggedLately(boardName, uuid);

  const compared = useMemo(
    () => ({ boardName, uuid, name, difficulty: difficulty || null, angle }),
    [boardName, uuid, name, difficulty, angle],
  );
  const { picking, pick } = useCompareTries({
    climb: compared,
    owner: userId,
    surface: 'logbook',
    onReady: openCompare,
  });
  const press = useCallback(() => {
    if (!last) {
      void pick();
      return;
    }
    trackOpened('logbook', 'saved', last);
    openCompare(last.id, false);
  }, [last, pick]);

  const getting = useGettingWords();
  const isAdding = getting !== null;
  const add = useCallback(
    () => posting?.pick(videoPostTarget(climb, { boardName, layoutId, sizeId, setIds, angle }, isMirrored)),
    [posting, climb, boardName, layoutId, sizeId, setIds, angle, isMirrored],
  );
  // Only the row with the button for it says how their own video is doing.
  const isGetting = getting !== null && lately !== null;
  const row = useKeptHeight(isGetting);

  if (!comparisons || !(last || lately || picking)) {
    return null;
  }
  const line = () => {
    if (getting && isGetting) {
      return getting.whyLong ?? getting.line;
    }
    if (picking) {
      return t('offer.getting');
    }
    if (!last) {
      return posting ? t('offer.filmedIt') : t('offer.filmed');
    }
    return last.moves.length === 0 ? t('lineUp.atStart') : t('lineUp.onMoves', { count: last.moves.length });
  };
  const words = line();
  const compareAction: CardAction | null = compares
    ? {
        title: t('offer.compare'),
        onPress: press,
        loading: picking,
        disabled: isAdding,
        // VoiceOver comes back to the button when the picker closes. Android reads the live region above.
        accessibilityLabel: picking && Platform.OS === 'ios' ? words : undefined,
      }
    : null;
  const addAction: CardAction | null =
    posting && lately
      ? {
          title: t('offer.addVideo'),
          onPress: add,
          loading: isAdding,
          disabled: picking,
          accessibilityLabel: isAdding && Platform.OS === 'ios' ? words : undefined,
        }
      : null;
  // A send is for showing. A try is for working out the next one.
  const [first, second] = lately === 'send' ? [addAction, compareAction] : [compareAction, addAction];
  const primary = first ?? second;
  const secondary = first && second;
  if (!primary) {
    return null;
  }
  const besideAdd = primary === addAction ? 'primary' : 'secondary';
  return (
    <View style={[style, row.style]} onLayout={row.onLayout}>
      <CardActionRow
        leading={
          <Text
            variant={isGetting ? 'footnote' : 'subheadline'}
            color={systemColors.secondaryLabel}
            accessibilityLiveRegion="polite"
          >
            {words}
          </Text>
        }
        leadingBeside={isGetting ? besideAdd : undefined}
        leadingKey={words}
        secondary={secondary ? { ...secondary, variant: 'text', size: 'small' } : undefined}
        primary={{ ...primary, variant: 'tonal', size: 'small' }}
        testID="compare-offer"
      />
    </View>
  );
}

/**
 * What the climber's newest log of the past week here was, or null without one.
 * The same rows, and the same request, as the Logbook card this sits in.
 */
function useLoggedLately(boardName: BoardName, climbUuid: string): 'send' | 'try' | null {
  const climbs = useMemo(() => [climbUuid], [climbUuid]);
  const { logbook } = useLogbook(boardName, climbs);
  return useMemo(() => {
    let newest = nowMs() - OFFERED_FOR_DAYS * DAY_MS;
    let latest: 'send' | 'try' | null = null;
    for (const { climb_uuid: logged, climbed_at: at, is_ascent: isSend } of logbook) {
      const loggedAt = logged === climbUuid ? parseTickTime(at).valueOf() : NaN;
      if (loggedAt >= newest) {
        newest = loggedAt;
        latest = isSend ? 'send' : 'try';
      }
    }
    return latest;
  }, [logbook, climbUuid]);
}
