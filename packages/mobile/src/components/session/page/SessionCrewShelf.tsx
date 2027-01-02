import { getGradeColor } from '@boardsesh/board-constants/grade-colors';
import type { SessionDetailTick } from '@boardsesh/shared-schema';
import { memo, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, StyleSheet, View, type ColorValue, type ListRenderItemInfo } from 'react-native';
import { useGradeFormat } from '../../../hooks/use-grade-format';
import { hapticLight } from '../../../lib/haptics';
import { useScopedRouter } from '../../../lib/routing/scoped-navigation';
import { useTheme } from '../../../providers/theme-provider';
import { borderRadius, spacing } from '../../../theme/tokens';
import { MIN_TOUCH_TARGET } from '../../../theme/touch-target';
import { Avatar } from '../../Avatar';
import type { ClimbArtThumbnail } from '../../ClimbArtCard';
import { ClimbCover } from '../../home/cards/ClimbCover';
import { Icon } from '../../Icon';
import type { IconName } from '../../icon-map';
import { PressableSurface } from '../../PressableSurface';
import { ShelfSection } from '../../ShelfHeader';
import { Text } from '../../Text';
import { coverClimbOf } from '../SessionCoverBoard';
import { useResultWords } from '../SessionCoverLines';
import type { SessionStanding } from './session-standing';

const SIZE = 160;
const FACE_SIZE = 32;
const GAP = spacing[3];

const keyOf = ({ participant }: SessionStanding) => participant.userId;
const Gap = () => <View style={styles.gap} />;

type SessionCrewShelfProps = {
  /** From `sessionStandings`. */
  standings: readonly SessionStanding[];
  onOpenClimb: (tick: SessionDetailTick) => void;
  /** The stories' own, which reports when its art has painted. */
  Thumbnail?: ClimbArtThumbnail;
};

/** Who did what: each climber's hardest send, and their numbers. Nothing in a session of one. */
export const SessionCrewShelf = memo(function SessionCrewShelf({
  standings,
  onOpenClimb,
  Thumbnail,
}: SessionCrewShelfProps) {
  const { t } = useTranslation('session');
  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<SessionStanding>) => (
      <ClimberCard standing={item} onOpenClimb={onOpenClimb} Thumbnail={Thumbnail} />
    ),
    [onOpenClimb, Thumbnail],
  );
  if (standings.length < 2) {
    return null;
  }
  return (
    <ShelfSection title={t('mobile.sessionPage.crew')}>
      <FlatList
        horizontal
        data={standings}
        renderItem={renderItem}
        keyExtractor={keyOf}
        ItemSeparatorComponent={Gap}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.shelf}
        initialNumToRender={3}
        maxToRenderPerBatch={3}
        windowSize={3}
      />
    </ShelfSection>
  );
});

type ClimberCardProps = Pick<SessionCrewShelfProps, 'onOpenClimb' | 'Thumbnail'> & { standing: SessionStanding };

const ClimberCard = memo(function ClimberCard({
  standing: { participant, best, tried },
  onOpenClimb,
  Thumbnail,
}: ClimberCardProps) {
  const { t } = useTranslation('session');
  const { t: tFeed } = useTranslation('feed');
  const { formatGrade } = useGradeFormat();
  const resultOf = useResultWords();
  const shown = best ?? tried;
  const climb = useMemo(() => (shown ? coverClimbOf(shown.tick) : null), [shown]);
  const openClimb = useCallback(() => {
    if (shown) {
      onOpenClimb(shown.tick);
    }
  }, [onOpenClimb, shown]);
  // Only a climb that was sent lends its grade and its colour.
  const grade = best ? formatGrade(best.gradeName, best.tick.boardType) : null;
  return (
    <View style={styles.card}>
      {shown && climb ? (
        <PressableSurface
          onPress={openClimb}
          feedback="opacity"
          accessibilityRole="button"
          accessibilityLabel={[
            tFeed('mobile.home.sections.beta.openClimb', { climb: shown.tick.climbName ?? t('detail.unknownClimb') }),
            grade,
            resultOf(shown.tick),
          ]
            .filter(Boolean)
            .join(', ')}
        >
          <ClimbCover
            climb={climb}
            size={SIZE}
            gradeColor={best ? getGradeColor(best.gradeName) : null}
            grade={grade}
            mirrored={shown.tick.isMirror}
            Thumbnail={Thumbnail}
          />
        </PressableSurface>
      ) : (
        <View style={styles.empty} />
      )}
      <Climber participant={participant} />
    </View>
  );
});

function Climber({ participant }: Pick<SessionStanding, 'participant'>) {
  const { userId, displayName, avatarUrl, sends, flashes, attempts } = participant;
  const { t } = useTranslation('session');
  const { t: tFeed } = useTranslation('feed');
  const { brandColors, systemColors } = useTheme();
  const router = useScopedRouter();
  const openProfile = useCallback(() => {
    hapticLight();
    router.push({ pathname: '/users/[userId]', params: { userId } });
  }, [router, userId]);
  const name = displayName?.trim();
  const shownName = name || t('mobile.climberLogs.unknownClimber');
  const spoken = [
    shownName,
    tFeed('sessionFeedCard.sendsCount', { count: sends }),
    tFeed('sessionFeedCard.flashesCount', { count: flashes }),
    tFeed('sessionFeedCard.attempts', { count: attempts }),
  ].join(', ');
  const words = (
    <>
      <Avatar name={name} uri={avatarUrl} size={FACE_SIZE} />
      <View style={styles.words}>
        <Text variant="subheadline" emphasized numberOfLines={1}>
          {shownName}
        </Text>
        <View style={styles.tally}>
          <Count icon="tick.fill" color={brandColors.success} amount={sends} />
          {flashes > 0 ? <Count icon="flash.fill" color={brandColors.warning} amount={flashes} /> : null}
          <Count icon="circle" color={systemColors.secondaryLabel} amount={attempts} />
        </View>
      </View>
    </>
  );
  // Somebody who is left unnamed has no profile to open.
  return name ? (
    <PressableSurface
      onPress={openProfile}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={spoken}
      accessibilityHint={t('mobile.sessionPage.opensProfile')}
      style={styles.who}
    >
      {words}
    </PressableSurface>
  ) : (
    <View accessible accessibilityLabel={spoken} style={styles.who}>
      {words}
    </View>
  );
}

function Count({ icon, color, amount }: { icon: IconName; color: ColorValue; amount: number }) {
  return (
    <View style={styles.count}>
      <Icon name={icon} size={12} color={color} />
      <Text variant="footnote" tone="secondary" numeric>
        {amount}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  shelf: { paddingHorizontal: spacing[4] },
  gap: { width: GAP },
  card: { width: SIZE },
  empty: { width: SIZE, height: SIZE, borderRadius: borderRadius.xl, backgroundColor: 'rgba(128,128,128,0.18)' },
  who: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingTop: spacing[2],
    minHeight: MIN_TOUCH_TARGET,
  },
  words: { flex: 1, minWidth: 0 },
  tally: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing[2] },
  count: { flexDirection: 'row', alignItems: 'center', gap: 3 },
});
