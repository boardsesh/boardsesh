import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { formatBoardDisplayName } from '@boardsesh/board-config';
import { getLayoutDisplayName } from '@boardsesh/profile-stats';
import type { PrivacyAudience } from '@boardsesh/graphql/operations/privacy';
import { Text } from '../Text';
import { Icon } from '../Icon';
import { TextAction } from '../TextAction';
import { AudiencePicker } from '../privacy/AudiencePicker';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import type { PlaylistCreateAudience } from './use-playlist-create-audience';

/**
 * The board a public playlist is found on, by its layout ("Kilter Original",
 * "MoonBoard 2016"). Null for a spray wall (its layout is the wall itself) and
 * for a layout the bundled tables do not know.
 */
export function playlistAudienceBoardLabel(boardName: string, layoutId: number): string | null {
  if (boardName === 'spray') {
    return null;
  }
  const label = getLayoutDisplayName(boardName, layoutId);
  return label === `${formatBoardDisplayName(boardName)} (Layout ${layoutId})` ? null : label;
}

export type PlaylistAudienceBoard = { boardType: string; layoutId: number };

export function playlistAudienceCaption(
  t: TFunction<'playlists'>,
  audience: PrivacyAudience,
  board: PlaylistAudienceBoard | null | undefined,
): string {
  if (audience === 'followers') {
    return t('create.audience.followers');
  }
  if (audience === 'only_me') {
    return t('create.audience.onlyMe');
  }
  if (board?.boardType === 'spray') {
    return t('create.audience.publicSpraywall');
  }
  const boardLabel = board ? playlistAudienceBoardLabel(board.boardType, board.layoutId) : null;
  return boardLabel ? t('create.audience.public', { board: boardLabel }) : t('create.audience.publicThisBoard');
}

/**
 * One line under a new playlist's name: who can find it, and "Change", which
 * opens the same AudiencePicker the rest of the app publishes with. Used by
 * every create path so a new playlist reads the same wherever it is made.
 */
export function PlaylistAudienceCaption({
  audience,
  board,
  disabled = false,
}: {
  audience: PlaylistCreateAudience;
  /** The board the playlist is made for; without one the line says "this board". */
  board: PlaylistAudienceBoard | null | undefined;
  disabled?: boolean;
}) {
  const { t } = useTranslation('playlists');
  const { t: tSettings } = useTranslation('settings');
  const { systemColors } = useTheme();
  const [pickerOpen, setPickerOpen] = useState(false);
  if (audience.loading) {
    return null;
  }
  return (
    <View style={styles.container}>
      {audience.revisionChanged ? (
        <Text accessibilityRole="alert" variant="footnote" color={systemColors.error}>
          {tSettings('privacy.revisionChanged')}
        </Text>
      ) : null}
      {pickerOpen && audience.canChange ? (
        <AudiencePicker
          audience={audience.audience}
          options={audience.options}
          onChange={audience.chooseAudience}
          confirmPublic={audience.confirmPublic}
          reconfirmPublic={audience.revisionChanged}
          disabled={disabled}
          defaultExpanded
          onExpandedChange={(expanded) => {
            if (!expanded) {
              setPickerOpen(false);
            }
          }}
        />
      ) : (
        <View style={styles.row}>
          <Icon
            name={audience.audience === 'public' ? 'people' : 'lock'}
            size={14}
            color={systemColors.secondaryLabel}
          />
          <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.caption}>
            {playlistAudienceCaption(t, audience.audience, board)}
          </Text>
          {audience.canChange && !disabled ? (
            <TextAction
              label={t('create.audience.change')}
              accessibilityLabel={t('create.audience.changeA11y')}
              onPress={() => setPickerOpen(true)}
            />
          ) : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing[2],
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  caption: {
    flex: 1,
  },
});
