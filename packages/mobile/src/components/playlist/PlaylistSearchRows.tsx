import { memo, useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { PlaylistCreator } from '@boardsesh/graphql/operations/playlists';
import { Avatar } from '../Avatar';
import { Icon } from '../Icon';
import { ListRow } from '../ListRow';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';

const AVATAR_SIZE = 36;

type PlaylistSearchCreatorRowProps = {
  creator: PlaylistCreator;
  /**
   * The brand the server counted the climber's playlists on ("Kilter"), when
   * the search is narrowed to one; null when the count spans every board.
   */
  countBrand: string | null;
  /** One stable handler for every row; the row passes its own user id back. */
  onPressUserId: (userId: string) => void;
};

/**
 * A climber in search's Climbers section: "Sam", "3 playlists". Opens their
 * profile. A narrowed search counts the climber's playlists on the whole brand,
 * not just the layout, so the count names the brand: "3 Kilter playlists".
 */
export const PlaylistSearchCreatorRow = memo(function PlaylistSearchCreatorRow({
  creator,
  countBrand,
  onPressUserId,
}: PlaylistSearchCreatorRowProps) {
  const { t } = useTranslation('playlists');
  const { userId, displayName, avatarUrl, playlistCount } = creator;
  const countLabel = countBrand
    ? t('library.search.creatorBrandPlaylists', { count: playlistCount, brand: countBrand })
    : t('library.search.creatorPlaylists', { count: playlistCount });
  const handlePress = useCallback(() => onPressUserId(userId), [onPressUserId, userId]);
  return (
    <ListRow
      title={displayName}
      subtitle={countLabel}
      leading={<Avatar uri={avatarUrl ?? undefined} name={displayName} size={AVATAR_SIZE} />}
      showChevron
      onPress={handlePress}
      accessibilityLabel={`${displayName}, ${countLabel}`}
      accessibilityHint={t('library.search.creatorHint')}
    />
  );
});

type PlaylistSearchRecentRowProps = {
  query: string;
  onPressQuery: (query: string) => void;
};

/** A recent search. A tap searches it again. */
export const PlaylistSearchRecentRow = memo(function PlaylistSearchRecentRow({
  query,
  onPressQuery,
}: PlaylistSearchRecentRowProps) {
  const { t } = useTranslation('playlists');
  const { systemColors } = useTheme();
  const handlePress = useCallback(() => onPressQuery(query), [onPressQuery, query]);
  return (
    <ListRow
      title={query}
      leading={
        <View style={styles.recentGlyph}>
          <Icon name="history" size={18} color={systemColors.secondaryLabel} />
        </View>
      }
      onPress={handlePress}
      accessibilityHint={t('library.search.recentHint')}
    />
  );
});

const styles = StyleSheet.create({
  recentGlyph: {
    width: AVATAR_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing[1],
  },
});
