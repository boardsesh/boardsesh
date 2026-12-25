import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '../../theme/tokens';
import type { PlaylistDetailEmptyState } from '../playlist/playlist-detail-types';
import { Text } from '../Text';

/** Above the rows, with no signal: how many saved climbs this phone has no copy of. */
export function ClimbLaterNotOnPhoneNote({ count }: { count: number }) {
  const { t } = useTranslation('playlists');
  return (
    <View style={styles.note}>
      <Text variant="footnote" tone="secondary">
        {t('library.smart.climbLater.notOnPhone', { count })}
      </Text>
    </View>
  );
}

/**
 * What the list says with no climbs in it: the phone has no copy of them, every
 * one was sent, or nothing is saved. Names no button to save with until one ships.
 */
export function useClimbLaterEmptyState({
  notOnPhoneCount,
  holdsSentClimbs,
}: {
  notOnPhoneCount: number;
  holdsSentClimbs: boolean;
}): PlaylistDetailEmptyState {
  const { t } = useTranslation('playlists');
  return useMemo(() => {
    const words = () => {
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
  }, [notOnPhoneCount, holdsSentClimbs, t]);
}

const styles = StyleSheet.create({
  note: { paddingHorizontal: spacing[4], paddingVertical: spacing[2] },
});
