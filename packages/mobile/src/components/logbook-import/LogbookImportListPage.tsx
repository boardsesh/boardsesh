import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { LogbookImportStatus } from '@boardsesh/graphql/operations';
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
  type ListRowKey,
  type LogbookImportBrand,
} from '../../lib/logbook-import/logbook-import-model';
import { brandName, pillProps } from './logbook-import-copy';
import { IconTile, ListFootnote, LogbookImportPage, logbookImportStyles } from './logbook-import-chrome';
import { LogbookImportRowsList } from './LogbookImportRowsList';

export type LogbookImportListPageProps = {
  /** In display order, the climber's main board first. */
  rows: readonly ListRowKey[];
  imports: readonly LogbookImportStatus[] | undefined;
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
        <LogbookImportRowsList
          rows={rows}
          imports={imports}
          onPressRow={onPressRow}
          onArtReady={onArtReady}
          onArtError={onArtError}
        />
        <ListFootnote>{t('importLogbook.footer')}</ListFootnote>
      </View>
    </LogbookImportPage>
  );
}

export type OtherBoardsPageProps = {
  imports: readonly LogbookImportStatus[] | undefined;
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
