import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { BottomActionBar } from '../BottomActionBar';
import { Text } from '../Text';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import type { ListRowKey } from '../../lib/logbook-import/logbook-import-model';
import { ListFootnote, logbookImportStyles } from './logbook-import-chrome';
import { LogbookImportRowsList } from './LogbookImportRowsList';

/** Every brand row, in the import list's order: nothing is known yet to put one first. */
const ROWS: readonly ListRowKey[] = ['kilter', 'moonboard', 'tension', 'other'];

export type LogbookPickPageProps = {
  onPressRow: (row: ListRowKey) => void;
  onNotNow: () => void;
  onArtReady?: (row: ListRowKey) => void;
  onArtError?: (error: unknown) => void;
};

/**
 * "Which app did you log on?" — the logbook offer before the first board pick.
 * No board is picked yet, so it cannot say "Bring your Kilter logbook"; it asks
 * instead, with the import list's own rows. A row opens that brand's import.
 *
 * The same decision screen as the branded offer (`LogbookOfferPage`): the
 * question, the answers as rows, and "Not now" in the bottom action bar
 * (docs/mobile/mobile-sheets-vs-routes.md, "Where actions go").
 *
 * Prop-driven so a story renders it; `LogbookPickRoute` owns the offer.
 */
export function LogbookPickPage({ onPressRow, onNotNow, onArtReady, onArtError }: LogbookPickPageProps) {
  const { t } = useTranslation('settings');
  const { systemColors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      testID="logbook-pick"
      accessibilityViewIsModal
      style={[styles.root, { backgroundColor: systemColors.groupedBackground, paddingTop: insets.top }]}
    >
      <ScrollView style={styles.root} contentContainerStyle={styles.content}>
        <View style={logbookImportStyles.centredHeader}>
          <Text variant="largeTitle" accessibilityRole="header" style={logbookImportStyles.centredText}>
            {t('importLogbook.offer.titlePick')}
          </Text>
          <Text variant="body" color={systemColors.secondaryLabel} style={logbookImportStyles.centredText}>
            {t('importLogbook.offer.bodyPick')}
          </Text>
        </View>
        <View style={logbookImportStyles.list}>
          <LogbookImportRowsList
            rows={ROWS}
            imports={undefined}
            onPressRow={onPressRow}
            onArtReady={onArtReady}
            onArtError={onArtError}
          />
          <ListFootnote>{t('importLogbook.footer')}</ListFootnote>
        </View>
      </ScrollView>
      <BottomActionBar
        placement="screen"
        testID="logbook-pick-answers"
        actions={[{ title: t('importLogbook.offer.notNow'), onPress: onNotNow, testID: 'logbook-pick-not-now' }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing[5],
    paddingVertical: spacing[4],
    gap: spacing[4],
  },
});
