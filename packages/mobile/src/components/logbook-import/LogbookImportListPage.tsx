import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { LogbookImportRow } from '@boardsesh/graphql/operations/logbook-import-status';
import { ArtRow } from '../ArtRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { SheetTopBar } from '../SheetTopBar';
import { StatusPill } from '../StatusPill';
import { Text } from '../Text';
import { useTheme } from '../../providers/theme-provider';
import {
  OTHER_AURORA_BRANDS,
  listIntroFor,
  statusForBrand,
  statusForRow,
  type ListRowKey,
  type LogbookImportBrand,
} from '../../lib/logbook-import/logbook-import-model';
import { brandName, pillProps } from './logbook-import-copy';
import { IconTile, ListFootnote, LogbookImportPage, logbookImportStyles } from './logbook-import-chrome';
import { LogbookImportBrandArt } from './LogbookImportBrandArt';

export type LogbookImportListPageProps = {
  /** In display order, the climber's main board first. */
  rows: readonly ListRowKey[];
  imports: readonly LogbookImportRow[] | undefined;
  onPressRow: (row: ListRowKey) => void;
  onClose: () => void;
  onArtReady?: (row: ListRowKey) => void;
  onArtError?: (error: unknown) => void;
};

/** Step one: a row per brand, each with where its copy stands. */
export function LogbookImportListPage({
  rows,
  imports,
  onPressRow,
  onClose,
  onArtReady,
  onArtError,
}: LogbookImportListPageProps) {
  const { t } = useTranslation('settings');
  const { systemColors } = useTheme();
  const intro = listIntroFor(imports);
  const resolveIntro = () => {
    if (intro === 'under-way') {
      return t('importLogbook.intro.underWay');
    }
    return intro === 'done' ? t('importLogbook.intro.done') : t('importLogbook.intro.fresh');
  };
  const subtitleFor = (row: ListRowKey, linked: boolean): string => {
    switch (row) {
      case 'kilter':
      case 'tension':
        return linked ? t('importLogbook.rows.linkedKeepsComing') : t('importLogbook.rows.keepsComing');
      case 'moonboard':
        return t('importLogbook.rows.copiedOnce');
      case 'other':
        return t('importLogbook.rows.otherBrands');
    }
  };
  return (
    <LogbookImportPage
      testID="import-logbook-list"
      topBar={
        <SheetTopBar
          title={t('importLogbook.title')}
          leading={{ kind: 'close', onPress: onClose, accessibilityLabel: t('importLogbook.close') }}
        />
      }
    >
      <View style={logbookImportStyles.header}>
        <Text variant="body" color={systemColors.secondaryLabel}>
          {resolveIntro()}
        </Text>
      </View>
      <View style={logbookImportStyles.list}>
        <InsetGroupedList>
          {rows.map((row) => {
            const status = statusForRow(row, imports);
            const linked = status !== null && status.pill.kind !== 'sign-in-again';
            return (
              <ArtRow
                key={row}
                testID={`import-logbook-row-${row}`}
                art={<LogbookImportBrandArt row={row} size="regular" onArtReady={onArtReady} onArtError={onArtError} />}
                artSize="regular"
                title={row === 'other' ? t('importLogbook.rows.other') : brandName(row)}
                subtitle={subtitleFor(row, linked)}
                status={status ? <StatusPill {...pillProps(t, status.pill)} /> : undefined}
                accessory="chevron"
                onPress={() => onPressRow(row)}
              />
            );
          })}
        </InsetGroupedList>
        <ListFootnote>{t('importLogbook.footer')}</ListFootnote>
      </View>
    </LogbookImportPage>
  );
}

export type OtherBoardsPageProps = {
  imports: readonly LogbookImportRow[] | undefined;
  onPressBrand: (brand: LogbookImportBrand) => void;
  onBack: () => void;
};

/** "Other Aurora boards": the four smaller brands, each its own row. */
export function OtherBoardsPage({ imports, onPressBrand, onBack }: OtherBoardsPageProps) {
  const { t } = useTranslation('settings');
  const { systemColors } = useTheme();
  return (
    <LogbookImportPage
      testID="import-logbook-other"
      topBar={<SheetTopBar title={t('importLogbook.other.title')} leading={{ kind: 'back', onPress: onBack }} />}
    >
      <View style={logbookImportStyles.header}>
        <Text variant="body" color={systemColors.secondaryLabel}>
          {t('importLogbook.other.body')}
        </Text>
      </View>
      <View style={logbookImportStyles.list}>
        <InsetGroupedList>
          {OTHER_AURORA_BRANDS.map((brand) => {
            const status = statusForBrand(brand, imports);
            return (
              <ArtRow
                key={brand}
                testID={`import-logbook-brand-${brand}`}
                art={<IconTile name="boards" />}
                artSize="regular"
                title={brandName(brand)}
                subtitle={t('importLogbook.rows.signInOrFile')}
                status={status ? <StatusPill {...pillProps(t, status.pill)} /> : undefined}
                accessory="chevron"
                onPress={() => onPressBrand(brand)}
              />
            );
          })}
        </InsetGroupedList>
      </View>
    </LogbookImportPage>
  );
}
