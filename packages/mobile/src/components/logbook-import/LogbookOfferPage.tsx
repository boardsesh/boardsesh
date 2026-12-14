import { StyleSheet, View, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { ArtRow } from '../ArtRow';
import { BottomActionBar } from '../BottomActionBar';
import { InsetGroupedList } from '../InsetGroupedList';
import { Text } from '../Text';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { rowKeyForBrand, type ListRowKey } from '../../lib/logbook-import/logbook-import-model';
import type { LogbookOfferCopy } from '../../lib/logbook-import/logbook-offer-copy';
import { brandName, offerBody, offerTitle, trustLine, worksWithLine } from './logbook-import-copy';
import { IconTile, logbookImportStyles, TrustLine } from './logbook-import-chrome';
import { LogbookImportBrandArt } from './LogbookImportBrandArt';

const BOARD_ART_SIZE = 168;

export type LogbookOfferPageProps = {
  copy: LogbookOfferCopy;
  /** The app's language, for the month in "since March". */
  locale: string;
  now: Date;
  onBring: () => void;
  onNotNow: () => void;
  onDifferentBoard: () => void;
  onArtReady?: (row: ListRowKey) => void;
  onArtError?: (error: unknown) => void;
};

/**
 * The once-only "bring your logbook" page. A decision screen: one question
 * with two answers and nothing to edit, so the answers sit in the bottom action
 * bar (docs/mobile/mobile-sheets-vs-routes.md, "Where actions go") and nothing
 * else floats mid-page. Another board is a row, the way out of a wrong guess.
 *
 * Prop-driven so a story renders it; `LogbookOfferRoute` owns the offer.
 */
export function LogbookOfferPage({
  copy,
  locale,
  now,
  onBring,
  onNotNow,
  onDifferentBoard,
  onArtReady,
  onArtError,
}: LogbookOfferPageProps) {
  const { t } = useTranslation('settings');
  const { systemColors } = useTheme();
  const insets = useSafeAreaInsets();
  const { brand } = copy;
  return (
    <View
      testID="logbook-offer"
      accessibilityViewIsModal
      style={[styles.root, { backgroundColor: systemColors.groupedBackground, paddingTop: insets.top }]}
    >
      <ScrollView style={styles.root} contentContainerStyle={styles.content}>
        <View style={logbookImportStyles.centredHeader}>
          <View style={styles.art}>
            <LogbookImportBrandArt
              row={rowKeyForBrand(brand)}
              size={BOARD_ART_SIZE}
              onArtReady={onArtReady}
              onArtError={onArtError}
            />
          </View>
          <Text variant="largeTitle" accessibilityRole="header" style={logbookImportStyles.centredText}>
            {offerTitle(t, brand, copy.title, locale, now)}
          </Text>
          <Text variant="body" color={systemColors.secondaryLabel} style={logbookImportStyles.centredText}>
            {offerBody(t, copy.body)}
          </Text>
        </View>
        <View style={logbookImportStyles.list}>
          <InsetGroupedList>
            <ArtRow
              art={<IconTile name="boards" />}
              artSize="regular"
              title={t('importLogbook.offer.differentBoard')}
              subtitle={t('importLogbook.offer.differentBoardDetail')}
              accessory="chevron"
              onPress={onDifferentBoard}
              testID="logbook-offer-different-board"
            />
          </InsetGroupedList>
        </View>
        <View style={styles.trust}>
          <TrustLine icon="lock">{trustLine(t, brand)}</TrustLine>
          <TrustLine icon="info">{worksWithLine(t, brand)}</TrustLine>
        </View>
      </ScrollView>
      <BottomActionBar
        placement="screen"
        emphasis="first"
        testID="logbook-offer-answers"
        actions={[
          {
            title: t('importLogbook.offer.bring', { boardName: brandName(brand) }),
            onPress: onBring,
            testID: 'logbook-offer-bring',
          },
          { title: t('importLogbook.offer.notNow'), onPress: onNotNow, testID: 'logbook-offer-not-now' },
        ]}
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
  art: {
    marginBottom: spacing[2],
  },
  trust: {
    gap: spacing[2],
    paddingHorizontal: spacing[1],
  },
});
