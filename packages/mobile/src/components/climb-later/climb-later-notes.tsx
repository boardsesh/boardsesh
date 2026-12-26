import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '../../theme/tokens';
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

/** Above the rows while the climbs that would go are counted, before the confirm. */
export function ClimbLaterCountingNote() {
  const { t } = useTranslation('playlists');
  return <Note>{t('library.smart.climbLater.clear.counting')}</Note>;
}

/** Above the rows while Clear list or Remove sent climbs takes some off. */
export function ClimbLaterClearingNote() {
  const { t } = useTranslation('playlists');
  return <Note>{t('library.smart.climbLater.clear.running')}</Note>;
}

/**
 * What the list says with no climbs in it: they are being taken off, the phone has
 * no copy of them, or nothing is saved, which says where a climb to save comes from.
 */
export function useClimbLaterEmptyState({
  notOnPhoneCount,
  isClearing = false,
}: {
  notOnPhoneCount: number;
  isClearing?: boolean;
}): PlaylistDetailEmptyState {
  const { t } = useTranslation('playlists');
  return useMemo(() => {
    const words = () => {
      if (isClearing) {
        return { title: t('library.smart.climbLater.clear.running') };
      }
      return notOnPhoneCount > 0
        ? {
            title: t('library.smart.climbLater.empty.notOnPhoneTitle'),
            supporting: t('library.smart.climbLater.notOnPhone', { count: notOnPhoneCount }),
          }
        : {
            title: t('library.smart.climbLater.empty.title'),
            supporting: t('library.smart.climbLater.empty.supporting'),
          };
    };
    return { icon: 'save', ...words(), supportingOnGlass: true };
  }, [notOnPhoneCount, isClearing, t]);
}

const styles = StyleSheet.create({
  note: { paddingHorizontal: spacing[4], paddingVertical: spacing[2] },
});
