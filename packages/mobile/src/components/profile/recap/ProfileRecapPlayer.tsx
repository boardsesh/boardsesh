import { buildRecapPages, createLocalCalendar, type ProfileSummary, type RecapPage } from '@boardsesh/profile-stats';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, AppState, StyleSheet, View } from 'react-native';
import { useReduceMotion } from '../../../hooks/use-reduce-motion';
import { useScreenReaderEnabled } from '../../../hooks/use-screen-reader-enabled';
import { nowMs } from '../../../lib/clock';
import { useProfile } from '../../../lib/graphql/hooks';
import { usePrivacySettings } from '../../../lib/graphql/hooks/use-privacy';
import { profileScopeKey, useProfileScope } from '../../../lib/profile-scope-store';
import { useProfileSummary } from '../../../lib/profile-summary/use-profile-summary';
import { useRecapShare } from '../../../lib/profile-summary/use-recap-share';
import { spacing } from '../../../theme/tokens';
import { Button } from '../../Button';
import { Text } from '../../Text';
import type { TopSendCardItem } from '../TopSendsShelf';
import { useProfileFormat } from '../use-profile-format';
import { recapColors } from './recap-palette';
import { recapTitle } from './recap-page-text';
import { RecapPlayerView } from './RecapPlayerView';
import { useRecapPlayedOnExit } from './use-recap-played';
import { useRecapPlayer } from './use-recap-player';

function useAppActive(): boolean {
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => setActive(state === 'active'));
    return () => subscription.remove();
  }, []);
  return active;
}

type ReadyProps = {
  summary: ProfileSummary;
  pages: RecapPage[];
  art: TopSendCardItem | null;
  onClose: () => void;
};

/** One recap, played: the player, its share flow and its `Recap Played` on the way out. */
function RecapPlayerReady({ summary, pages, art, onClose }: ReadyProps) {
  const format = useProfileFormat();
  const recap = summary.recap;
  const kind = recap?.kind ?? 'soFar';
  const month = recap?.month ?? '';
  const reduceMotion = useReduceMotion();
  const screenReader = useScreenReaderEnabled();
  const appActive = useAppActive();
  const isPrivate = usePrivacySettings().data?.isPrivate === true;
  const title = recapTitle(kind, month, format);
  const share = useRecapShare({ month, boardType: summary.scope.boardType, kind, title });
  const player = useRecapPlayer({
    pageCount: pages.length,
    paused: screenReader || !appActive || share.sharing,
  });

  useRecapPlayedOnExit(kind, player.state.viewed, player.state.completed);

  const shareControls = useMemo(
    () =>
      pages.some((page) => page.kind === 'share' && page.shareable)
        ? { available: share.available, sharing: share.sharing, error: share.error, onShare: share.share }
        : null,
    [pages, share.available, share.sharing, share.error, share.share],
  );

  return (
    <RecapPlayerView
      pages={pages}
      title={title}
      player={player}
      format={format}
      art={art}
      reduceMotion={reduceMotion}
      screenReader={screenReader}
      share={shareControls}
      isPrivate={isPrivate}
      onClose={onClose}
    />
  );
}

/** A key for one set of pages: a refetch that changes them starts the story over. */
function pagesKey(pages: readonly RecapPage[]): string {
  return pages.map((page) => page.kind).join(',');
}

/**
 * The signed-in climber's recap for the scope the Profile shows: the same `profileSummary` answer
 * (same query key, so it comes from the cache), cut into story pages.
 */
export function ProfileRecapPlayer({ onClose }: { onClose: () => void }) {
  const { t } = useProfileFormat();
  const { data: profile } = useProfile();
  const userId = profile?.id;
  const [scope] = useProfileScope(profileScopeKey('self', userId ?? ''));
  const { summary, recapTopSend, isCurrent, query } = useProfileSummary({ userId, scope, mode: 'self' });
  const current = isCurrent ? summary : null;
  // Today in the zone the summary was read in: a month in progress shows no weeks that have not started.
  const pages = useMemo(
    () =>
      current
        ? buildRecapPages(current.recap, current, createLocalCalendar(current.scope.timeZone).dateOf(nowMs()))
        : [],
    [current],
  );

  if (current && pages.length > 0) {
    return (
      <RecapPlayerReady key={pagesKey(pages)} summary={current} pages={pages} art={recapTopSend} onClose={onClose} />
    );
  }
  const waiting = query.isPending || (query.isFetching && !isCurrent);
  return (
    <View style={styles.placeholder}>
      {waiting ? (
        <ActivityIndicator color={recapColors.label} />
      ) : (
        <>
          <Text variant="title3" color={recapColors.label} style={styles.centred}>
            {t('mobile.profileSummary.recap.unavailable')}
          </Text>
          <Button title={t('mobile.profileSummary.recap.close')} variant="tonal" onPress={onClose} />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  placeholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[4],
    padding: spacing[5],
    backgroundColor: recapColors.ground,
  },
  centred: { textAlign: 'center' },
});
