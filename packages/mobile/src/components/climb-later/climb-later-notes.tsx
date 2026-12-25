import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '../../theme/tokens';
import type { ClimbLaterClearState } from '../../lib/climb-later/climb-later-clear-state';
import type { PlaylistDetailEmptyState } from '../playlist/playlist-detail-types';
import { Text } from '../Text';

function Note({ children }: { children: string }) {
  return (
    <View style={styles.note}>
      <Text variant="footnote" tone="secondary">
        {children}
      </Text>
    </View>
  );
}

/** Above the rows, with no signal: how many saved climbs this phone has no copy of. */
export function ClimbLaterNotOnPhoneNote({ count }: { count: number }) {
  const { t } = useTranslation('playlists');
  return <Note>{t('library.smart.climbLater.notOnPhone', { count })}</Note>;
}

/** Above the rows that Clear list is about to take off. */
export function ClimbLaterClearingNote() {
  const { t } = useTranslation('playlists');
  return <Note>{t('library.smart.climbLater.clear.running')}</Note>;
}

/**
 * What the list says with no climbs in it: it is being cleared, a clear did not
 * finish, the phone has no copy of them, every one was sent, or nothing is saved.
 * Names no button to save with until one ships.
 */
export function useClimbLaterEmptyState({
  notOnPhoneCount,
  holdsSentClimbs,
  clearState = 'idle',
}: {
  notOnPhoneCount: number;
  holdsSentClimbs: boolean;
  clearState?: ClimbLaterClearState;
}): PlaylistDetailEmptyState {
  const { t } = useTranslation('playlists');
  return useMemo(() => {
    const words = () => {
      if (clearState === 'running') {
        return { title: t('library.smart.climbLater.clear.running') };
      }
      if (clearState === 'unfinished') {
        return {
          title: t('library.smart.climbLater.empty.unfinishedTitle'),
          supporting: t('library.smart.climbLater.clear.unfinished'),
        };
      }
      if (notOnPhoneCount > 0) {
        return {
          title: t('library.smart.climbLater.empty.notOnPhoneTitle'),
          supporting: t('library.smart.climbLater.notOnPhone', { count: notOnPhoneCount }),
        };
      }
      return holdsSentClimbs
        ? {
            title: t('library.smart.climbLater.empty.sentTitle'),
            supporting: t('library.smart.climbLater.empty.sentSupporting'),
          }
        : {
            title: t('library.smart.climbLater.empty.title'),
            supporting: t('library.smart.climbLater.empty.supporting'),
          };
    };
    return { icon: 'save', ...words(), supportingOnGlass: true };
  }, [notOnPhoneCount, holdsSentClimbs, clearState, t]);
}

const styles = StyleSheet.create({
  note: { paddingHorizontal: spacing[4], paddingVertical: spacing[2] },
});
