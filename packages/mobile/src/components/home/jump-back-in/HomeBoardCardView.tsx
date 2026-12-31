import type { ReactNode } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { rememberedBoardCardHeight } from '../../../lib/home-board-card-memory';
import { useTheme } from '../../../providers/theme-provider';
import { borderRadius, spacing } from '../../../theme/tokens';
import { ART_SLOTS } from '../../art-slot';
import { Card } from '../../Card';
import { CardActionRow, type CardAction } from '../../CardActionRow';
import { Icon } from '../../Icon';
import { NavigationChevron } from '../../NavigationChevron';
import { PressableSurface } from '../../PressableSurface';
import { Text } from '../../Text';
import { guessedBoardCardHeight } from './board-card-place-height';
import type { HomeBoardCardState } from './home-board-card-model';

export type HomeBoardCardViewProps = {
  state: HomeBoardCardState;
  /** The board's art, in the `large` slot. Only drawn with a board. */
  thumbnail?: ReactNode;
  onClimb: () => void;
  onSwitchBoard: () => void;
  onFindBoard: () => void;
  onStartSession: () => void;
  onOpenSession: () => void;
  onJoinHere: () => void;
  onRetry: () => void;
};

// Keep the SwiftUI label inside its card as it scrolls under the iOS header.
const IN_HEADER = { ignoreContainerSafeArea: true } as const;

/**
 * The board you're on and one Climb button, for every state and with no live
 * reads. Text is never cut, so the angle stays whole at every text size.
 */
export function HomeBoardCardView({
  state,
  thumbnail,
  onClimb,
  onSwitchBoard,
  onFindBoard,
  onStartSession,
  onOpenSession,
  onJoinHere,
  onRetry,
}: HomeBoardCardViewProps) {
  const { t } = useTranslation('feed');
  const { t: tClimbs } = useTranslation('climbs');
  const { t: tCommon } = useTranslation('common');
  const { systemColors, brandColors } = useTheme();

  if (state.kind === 'loading') {
    return <BoardCardPlace />;
  }

  if (state.kind !== 'board') {
    const hasFailed = state.kind === 'failed';
    const primary: CardAction = hasFailed
      ? { title: tCommon('actions.retry'), onPress: onRetry, variant: 'outlined', testID: 'home-board-retry' }
      : { title: t('mobile.home.boardCard.findTitle'), onPress: onFindBoard, testID: 'home-board-find' };
    return (
      <Card>
        {/* The button under it says "Find your board", so a screen reader hears it once. */}
        <View
          style={styles.row}
          accessible
          accessibilityLabel={hasFailed ? undefined : t('mobile.home.boardCard.findBody')}
        >
          <View style={[styles.slot, styles.emptySlot, { borderColor: systemColors.tertiaryLabel }]} />
          <View style={styles.text}>
            <Text variant="title3" emphasized color={systemColors.label}>
              {hasFailed ? tClimbs('mobile.emptyState.boardRestoreFailed.title') : t('mobile.home.boardCard.findTitle')}
            </Text>
            <Text variant="subheadline" color={systemColors.secondaryLabel}>
              {hasFailed
                ? tClimbs('mobile.emptyState.boardRestoreFailed.description')
                : t('mobile.home.boardCard.findBody')}
            </Text>
          </View>
        </View>
        <CardActionRow align="fill" primary={{ size: 'large', ...IN_HEADER, ...primary }} style={styles.actions} />
      </Card>
    );
  }

  const { summary, session, climbingHere } = state;
  const caption = session
    ? [
        t('mobile.home.sections.session.running'),
        session.sends ? t('mobile.home.sections.session.lastWorkoutSends', { count: session.sends }) : null,
        session.partnerName ? t('mobile.home.boardCard.withClimber', { name: session.partnerName }) : null,
      ]
        .filter((part): part is string => !!part)
        .join(' · ')
    : t('mobile.home.boardCard.youreOn');

  return (
    <Card>
      <PressableSurface
        onPress={onSwitchBoard}
        feedback="opacity"
        rippleColor={systemColors.label as string}
        accessibilityRole="button"
        accessibilityLabel={[caption, summary.name, summary.detail].filter(Boolean).join(', ')}
        accessibilityHint={t('mobile.home.boardCard.switchHint')}
        style={styles.row}
        testID="home-board-switch"
      >
        <View style={styles.slot}>{thumbnail}</View>
        <View style={styles.text}>
          <View style={styles.inline}>
            {session ? (
              <View style={[styles.dot, { backgroundColor: brandColors.live }]} testID="home-board-live-dot" />
            ) : null}
            <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.shrink}>
              {caption}
            </Text>
          </View>
          <View style={styles.inline}>
            <Text variant="title3" emphasized color={systemColors.label} style={styles.shrink}>
              {summary.name}
            </Text>
            <Icon name="chevron.down" size={16} color={systemColors.secondaryLabel} />
          </View>
          {summary.detail ? (
            <Text variant="subheadline" color={systemColors.secondaryLabel}>
              {summary.detail}
            </Text>
          ) : null}
        </View>
      </PressableSurface>
      <CardActionRow
        align="fill"
        primary={{
          title: session ? t('mobile.home.boardCard.keepClimbing') : t('mobile.home.boardCard.climb'),
          size: 'large',
          onPress: onClimb,
          testID: 'home-board-climb',
          ...IN_HEADER,
        }}
        secondary={
          session
            ? {
                title: t('mobile.home.sections.session.open'),
                variant: 'text',
                onPress: onOpenSession,
                testID: 'home-board-open-session',
                ...IN_HEADER,
              }
            : {
                title: t('mobile.home.boardCard.startWithCrew'),
                variant: 'text',
                onPress: onStartSession,
                testID: 'home-board-start-session',
                ...IN_HEADER,
              }
        }
        style={styles.actionsOverText}
      />
      {/* Under the buttons, so somebody who starts climbing never moves Climb. */}
      {climbingHere > 0 ? (
        <PressableSurface
          onPress={onJoinHere}
          feedback="opacity"
          rippleColor={systemColors.label as string}
          accessibilityRole="button"
          accessibilityHint={t('mobile.liveSessions.a11y.hint')}
          style={styles.here}
          testID="home-board-climbing-here"
        >
          <View style={[styles.dot, { backgroundColor: brandColors.live }]} />
          <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.shrink}>
            {t('mobile.home.boardCard.climbingHere', { count: climbingHere })}
          </Text>
          <NavigationChevron />
        </PressableSurface>
      ) : null}
    </Card>
  );
}

/** The card's box until the board is read: as tall as the card was last time, so the sections under it stay put. */
function BoardCardPlace() {
  const { t } = useTranslation('common');
  const { systemColors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const height = rememberedBoardCardHeight(width, fontScale) ?? guessedBoardCardHeight(fontScale, Platform.OS);
  return (
    <Card style={{ height }}>
      <View accessible accessibilityLabel={t('actions.loading')} testID="home-board-loading">
        <View style={[styles.slot, { backgroundColor: systemColors.fill }]} />
      </View>
    </Card>
  );
}

const DOT_SIZE = 8;

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[4],
  },
  slot: {
    ...ART_SLOTS.large,
    flexShrink: 0,
    borderRadius: borderRadius.md,
  },
  emptySlot: {
    borderWidth: 2,
    borderStyle: 'dashed',
  },
  text: {
    flex: 1,
    minWidth: 0,
    gap: spacing[1],
  },
  inline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  shrink: {
    flexShrink: 1,
  },
  dot: {
    width: DOT_SIZE,
    height: DOT_SIZE,
    borderRadius: DOT_SIZE / 2,
    flexShrink: 0,
  },
  actions: {
    marginTop: spacing[4],
  },
  // The text button's own 44pt target already leaves air under its label.
  actionsOverText: {
    marginTop: spacing[4],
    marginBottom: -spacing[3],
  },
  here: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[2],
    minHeight: 44,
    marginTop: spacing[2],
    marginBottom: -spacing[3],
  },
});
