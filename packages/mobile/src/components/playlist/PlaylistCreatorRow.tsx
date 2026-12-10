import { memo, useCallback } from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { PlaylistCreatorSummary } from '@boardsesh/graphql/operations/playlists';
import { Avatar } from '../Avatar';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { scopedRouter as router } from '../../lib/routing/scoped-navigation';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';

const AVATAR_SIZE = 24;
// The row is the avatar's height; the slop takes the target to 44pt.
const HIT_SLOP = { top: 10, bottom: 10, left: 8, right: 8 } as const;

/**
 * "by Sam" under someone else's playlist title (#8387; round-3 cover header):
 * a 24pt face and the name, the way to everything else they share. Opens their
 * profile in the current stack. Sized to its content; the header places it.
 */
export const PlaylistCreatorRow = memo(function PlaylistCreatorRow({ creator }: { creator: PlaylistCreatorSummary }) {
  const { t } = useTranslation('playlists');
  const { systemColors } = useTheme();
  const { userId, displayName, avatarUrl } = creator;
  const openProfile = useCallback(() => {
    router.push({ pathname: '/users/[userId]', params: { userId } });
  }, [userId]);
  return (
    <PressableSurface
      onPress={openProfile}
      feedback="opacity"
      hitSlop={HIT_SLOP}
      accessibilityRole="button"
      accessibilityLabel={t('save.openCreator', { name: displayName })}
      style={styles.row}
    >
      <Avatar uri={avatarUrl} name={displayName} size={AVATAR_SIZE} accessibilityLabel="" />
      <Text variant="subheadline" emphasized numberOfLines={1} color={systemColors.label} style={styles.name}>
        {t('save.byCreator', { name: displayName })}
      </Text>
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], maxWidth: '100%' },
  name: { flexShrink: 1 },
});
