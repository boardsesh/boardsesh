import { memo, useCallback, useMemo } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { compareOpened } from '@boardsesh/analytics';
import { useLogbook } from '@boardsesh/board-react';
import { parseTickTime } from '@boardsesh/profile-stats';
import type { BoardName, Climb } from '@boardsesh/shared-schema';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { track } from '../../lib/analytics';
import { nowMs } from '../../lib/clock';
import { canCompareVideos } from '../../lib/video-compare/can-compare';
import { useAuth } from '../../providers/auth-provider';
import { useFeatureFlag } from '../../providers/feature-flags-provider';
import { useTheme } from '../../providers/theme-provider';
import { useSetting } from '../../settings';
import { CardActionRow } from '../CardActionRow';
import { Text } from '../Text';
import { useCompareTries } from './use-compare-tries';
import { useComparisons } from './use-comparisons';

/** Videos are compared soon after climbing. Past this the row would only be in the way. */
export const OFFERED_FOR_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

type CompareOfferProps = {
  climb: Climb;
  boardName: BoardName;
  angle: number;
  /** The room around the row. */
  style: StyleProp<ViewStyle>;
};

const openCompare = (id: string, lineUp: boolean) =>
  router.push({ pathname: '/compare', params: lineUp ? { id, lineUp: '1' } : { id } });

/**
 * The Logbook card's last row: compare two tries on this climb. There for a
 * week after a log here, and for as long as a pair of videos is on the phone.
 */
export const CompareOffer = memo(function CompareOffer(props: CompareOfferProps) {
  const on = useFeatureFlag('compare-tries') === true;
  const [wanted] = useSetting('logbookCompareOfferShown');
  const { isAuthenticated } = useAuth();
  if (!on || !wanted || !isAuthenticated || !canCompareVideos) {
    return null;
  }
  // A picker left open while the climber moves on must not open over the next climb.
  return <Offer key={`${props.boardName}:${props.climb.uuid}`} {...props} />;
});

function Offer({ climb, boardName, angle, style }: CompareOfferProps) {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  const { userId } = useStoredUserId(true);
  const { uuid, name, difficulty } = climb;
  const comparisons = useComparisons(userId);
  const last = comparisons?.find(
    ({ comparison, playable }) =>
      playable && comparison.climb.uuid === uuid && comparison.climb.boardName === boardName,
  )?.comparison;
  const loggedLately = useLoggedLately(boardName, uuid);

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
    const { id, mode, moves } = last;
    const opened = compareOpened({ surface: 'logbook', source: 'saved', mode, moves: moves.length });
    track(opened.name, opened.properties);
    openCompare(id, false);
  }, [last, pick]);

  if (!comparisons || !(last || loggedLately || picking)) {
    return null;
  }
  const line = () => {
    if (picking) {
      return t('offer.getting');
    }
    if (!last) {
      return t('offer.filmed');
    }
    return last.moves.length === 0 ? t('lineUp.atStart') : t('lineUp.onMoves', { count: last.moves.length });
  };
  const words = line();
  return (
    <View style={style}>
      <CardActionRow
        leading={
          <Text variant="subheadline" color={systemColors.secondaryLabel} accessibilityLiveRegion="polite">
            {words}
          </Text>
        }
        leadingKey={words}
        primary={{ title: t('offer.compare'), onPress: press, variant: 'tonal', size: 'small', loading: picking }}
        testID="compare-offer"
      />
    </View>
  );
}

/** The same rows, and the same request, as the Logbook card this sits in. */
function useLoggedLately(boardName: BoardName, climbUuid: string): boolean {
  const climbs = useMemo(() => [climbUuid], [climbUuid]);
  const { logbook } = useLogbook(boardName, climbs);
  return useMemo(() => {
    const since = nowMs() - OFFERED_FOR_DAYS * DAY_MS;
    return logbook.some(
      ({ climb_uuid: logged, climbed_at: at }) => logged === climbUuid && parseTickTime(at).valueOf() >= since,
    );
  }, [logbook, climbUuid]);
}
