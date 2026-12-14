import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ArtRow } from '../ArtRow';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { Text } from '../Text';
import { useTheme } from '../../providers/theme-provider';
import { withAlpha } from '../../theme/colors';
import { spacing } from '../../theme/tokens';
import type { MoonBoardImportAction } from '../../lib/moonboard-import/moonboard-import-flow';

/** Where a finished copy landed, each a way in from the done step. */
export type MoonBoardImportPlace = 'logbook' | 'favorites' | 'playlists';

/** The done step's hero: a success badge, the title and what happened, centred. */
export const MoonBoardImportDoneHero = memo(function MoonBoardImportDoneHero({
  loginDeleted,
}: {
  loginDeleted: boolean;
}) {
  const { t } = useTranslation('settings');
  const { systemColors, brandColors } = useTheme();
  return (
    <View style={styles.hero}>
      <View
        style={[styles.badge, { backgroundColor: withAlpha(brandColors.success, 0.16) }]}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      >
        <Icon name="confirm" size={34} color={brandColors.success} />
      </View>
      <Text variant="largeTitle" accessibilityRole="header" style={styles.centred}>
        {t('aurora.moonboard.logbookImport.done.title')}
      </Text>
      <Text variant="body" color={systemColors.secondaryLabel} style={styles.centred}>
        {loginDeleted
          ? t('aurora.moonboard.logbookImport.done.loginDeleted')
          : t('aurora.moonboard.logbookImport.done.body')}
      </Text>
    </View>
  );
});

/** A Settings-style glyph tile for an ArtRow's regular art slot. */
function GlyphTile({ name }: { name: IconName }) {
  const { systemColors } = useTheme();
  return (
    <View style={[styles.tile, { backgroundColor: systemColors.tertiaryFill }]}>
      <Icon name={name} size={18} color={systemColors.accent} />
    </View>
  );
}

/** "What came over": the logbook, favorites and playlists, each opening where it landed. */
export const MoonBoardImportCopiedList = memo(function MoonBoardImportCopiedList({
  onOpen,
}: {
  onOpen: (place: MoonBoardImportPlace) => void;
}) {
  const { t } = useTranslation('settings');
  return (
    <View style={styles.gutter}>
      <InsetGroupedList testID="moonboard-import-copied">
        <ArtRow
          testID="moonboard-import-open-logbook"
          art={<GlyphTile name="tick" />}
          artSize="regular"
          title={t('aurora.moonboard.logbookImport.done.copied.logbook')}
          subtitle={t('aurora.moonboard.logbookImport.done.copied.logbookDetail')}
          accessory="chevron"
          onPress={() => onOpen('logbook')}
        />
        <ArtRow
          testID="moonboard-import-open-favorites"
          art={<GlyphTile name="favorite.fill" />}
          artSize="regular"
          title={t('aurora.moonboard.logbookImport.done.copied.favorites')}
          subtitle={t('aurora.moonboard.logbookImport.done.copied.favoritesDetail')}
          accessory="chevron"
          onPress={() => onOpen('favorites')}
        />
        <ArtRow
          testID="moonboard-import-open-playlists"
          art={<GlyphTile name="playlist" />}
          artSize="regular"
          title={t('aurora.moonboard.logbookImport.done.copied.lists')}
          subtitle={t('aurora.moonboard.logbookImport.done.copied.listsDetail')}
          accessory="chevron"
          onPress={() => onOpen('playlists')}
        />
      </InsetGroupedList>
    </View>
  );
});

/**
 * Unlink as a plain red row in its own group at the end of the page, the way
 * iOS Settings ends an account page, with a footnote saying what stays.
 */
export const MoonBoardImportUnlinkGroup = memo(function MoonBoardImportUnlinkGroup({
  busy,
  onUnlink,
}: {
  /** Some call is running: the row is inert, with a spinner while it is the unlink. */
  busy: MoonBoardImportAction | null;
  onUnlink: () => void;
}) {
  const { t } = useTranslation('settings');
  const { systemColors } = useTheme();
  return (
    <View style={[styles.gutter, styles.unlinkGroup]}>
      <InsetGroupedList separatorInset="gutter">
        <InsetGroupedActionRow
          testID="moonboard-import-unlink"
          label={t('aurora.moonboard.logbookImport.unlink')}
          destructive
          disabled={busy !== null}
          loading={busy === 'unlink'}
          onPress={onUnlink}
        />
      </InsetGroupedList>
      <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.groupFootnote}>
        {t('aurora.moonboard.logbookImport.unlinkFootnote')}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  hero: {
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: spacing[2],
    paddingTop: spacing[6],
    paddingBottom: spacing[4],
  },
  badge: {
    width: 76,
    height: 76,
    borderRadius: 38,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing[2],
  },
  centred: {
    textAlign: 'center',
  },
  tile: {
    width: 36,
    height: 36,
    borderRadius: 9,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  // Pulls an InsetGroupedList back out to the 16pt list gutter from the page's 20pt.
  gutter: {
    marginHorizontal: -spacing[1],
  },
  unlinkGroup: {
    marginTop: spacing[4],
    gap: spacing[2],
  },
  groupFootnote: {
    paddingHorizontal: spacing[4],
  },
});
