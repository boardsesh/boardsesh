import { memo } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { rememberedClimbTilesHeight } from '../../../lib/home-climb-tiles-memory';
import { spacing } from '../../../theme/tokens';
import { QuickTileGrid, QuickTilePlaceholder } from '../../QuickTile';
import { guessedClimbTilesHeight } from './climb-tiles-place-height';
import { HomeActionTile } from './HomeActionTile';
import { HomeBoardPromptCard } from './HomeBoardPromptCard';
import type { HomeClimbTilesState } from './home-climb-tiles-model';

export type HomeClimbTilesViewProps = {
  state: HomeClimbTilesState;
  onClimb: () => void;
  onFindBoard: () => void;
  onStartSession: () => void;
  onOpenSession: () => void;
  onJoinHere: () => void;
  onRetry: () => void;
  /** The text size the columns follow. The system's, unless a story says otherwise. */
  fontScale?: number;
};

/**
 * Climb and Session, for every state and with no live reads. The board they are about is in the bar
 * (`HomeBoardPill`). Without one, a card on the page says how to get it.
 */
export const HomeClimbTilesView = memo(function HomeClimbTilesView({
  state,
  onClimb,
  onFindBoard,
  onStartSession,
  onOpenSession,
  onJoinHere,
  onRetry,
  fontScale,
}: HomeClimbTilesViewProps) {
  const { t } = useTranslation('feed');

  if (state.kind === 'loading') {
    return <HomeClimbTilesPlace />;
  }
  if (state.kind !== 'board') {
    return <HomeBoardPromptCard hasFailed={state.kind === 'failed'} onFindBoard={onFindBoard} onRetry={onRetry} />;
  }

  const climbTitle = state.session ? t('mobile.home.boardCard.keepClimbing') : t('mobile.home.boardCard.climb');
  return (
    <QuickTileGrid
      tiles={[
        {
          key: 'climb',
          element: (
            <HomeActionTile
              filled
              icon="play.fill"
              title={climbTitle}
              accessibilityLabel={climbTitle}
              onPress={onClimb}
              testID="home-board-climb"
            />
          ),
        },
        {
          key: 'session',
          element: (
            <SessionTile
              state={state}
              onStartSession={onStartSession}
              onOpenSession={onOpenSession}
              onJoinHere={onJoinHere}
            />
          ),
        },
      ]}
      style={styles.bleed}
      fontScale={fontScale}
      testID="home-climb-tiles"
      rowTestID="home-climb-tiles-row"
    />
  );
});

/** Opens the running session, joins the one climbers on this board are in, or starts one. */
function SessionTile({
  state,
  onStartSession,
  onOpenSession,
  onJoinHere,
}: {
  state: Extract<HomeClimbTilesState, { kind: 'board' }>;
} & Pick<HomeClimbTilesViewProps, 'onStartSession' | 'onOpenSession' | 'onJoinHere'>) {
  const { t } = useTranslation('feed');
  const { t: tSession } = useTranslation('session');
  const { session, climbingHere } = state;

  if (session) {
    const title = t('mobile.home.sections.session.open');
    const sends = session.sends ? t('mobile.home.sections.session.lastWorkoutSends', { count: session.sends }) : null;
    return (
      <HomeActionTile
        icon="people"
        title={title}
        detail={sends ?? t('mobile.liveSessions.live')}
        isLive
        accessibilityLabel={[
          title,
          t('mobile.home.sections.session.running'),
          sends,
          session.partnerName ? t('mobile.home.boardCard.withClimber', { name: session.partnerName }) : null,
        ]
          .filter(Boolean)
          .join(', ')}
        onPress={onOpenSession}
        testID="home-board-open-session"
      />
    );
  }

  const title = tSession('mobile.session.recordTab');
  if (climbingHere > 0) {
    return (
      <HomeActionTile
        icon="people"
        title={title}
        detail={t('mobile.home.boardCard.climbingHereShort', { count: climbingHere })}
        isLive
        accessibilityLabel={`${title}, ${t('mobile.home.boardCard.climbingHere', { count: climbingHere })}`}
        accessibilityHint={t('mobile.liveSessions.a11y.hint')}
        onPress={onJoinHere}
        testID="home-board-climbing-here"
      />
    );
  }
  return (
    <HomeActionTile
      icon="people"
      title={title}
      accessibilityLabel={t('mobile.home.boardCard.startWithCrew')}
      onPress={onStartSession}
      testID="home-board-start-session"
    />
  );
}

const PLACE_TILES = [
  { key: 'climb', element: <QuickTilePlaceholder /> },
  { key: 'session', element: <QuickTilePlaceholder /> },
];

/** The two tiles' boxes until the board is read, as tall as they were last time, so the sections under them stay put. */
export const HomeClimbTilesPlace = memo(function HomeClimbTilesPlace() {
  const { t } = useTranslation('common');
  const { width, fontScale } = useWindowDimensions();
  const height = rememberedClimbTilesHeight(width, fontScale) ?? guessedClimbTilesHeight(fontScale, Platform.OS);
  return (
    <View accessible accessibilityLabel={t('actions.loading')} style={{ height }} testID="home-board-loading">
      <QuickTileGrid
        tiles={PLACE_TILES}
        style={styles.bleed}
        testID="home-climb-tiles-place"
        rowTestID="home-climb-tiles-place-row"
      />
    </View>
  );
});

const styles = StyleSheet.create({
  // The grid insets itself, as the quick tiles under it; the section's column already does.
  bleed: { marginHorizontal: -spacing[4] },
});
