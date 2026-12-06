import { memo, useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { PlaylistCreatorSummary } from '@boardsesh/graphql/operations/playlists';
import { ListRow } from '../ListRow';
import { Avatar } from '../Avatar';
import { scopedRouter as router } from '../../lib/routing/scoped-navigation';
import { spacing } from '../../theme/tokens';

const AVATAR_SIZE = 28;

/**
 * "by Sam ›" under someone else's playlist hero (#8387): who made it, and the
 * way to everything else they share. Opens their profile in the current stack.
 */
export const PlaylistCreatorRow = memo(function PlaylistCreatorRow({ creator }: { creator: PlaylistCreatorSummary }) {
  const { t } = useTranslation('playlists');
  const { userId, displayName, avatarUrl } = creator;
  const openProfile = useCallback(() => {
    router.push({ pathname: '/users/[userId]', params: { userId } });
  }, [userId]);
  return (
    <View style={styles.container}>
      <ListRow
        title={t('save.byCreator', { name: displayName })}
        leading={<Avatar uri={avatarUrl} name={displayName} size={AVATAR_SIZE} accessibilityLabel="" />}
        showChevron
        showSeparator={false}
        onPress={openProfile}
        accessibilityLabel={t('save.openCreator', { name: displayName })}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  container: { paddingHorizontal: spacing[2] },
});
