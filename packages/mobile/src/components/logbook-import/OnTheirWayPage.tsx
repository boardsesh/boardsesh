import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { withAlpha } from '@boardsesh/velvet-tokens';
import { ArtRow } from '../ArtRow';
import { Icon } from '../Icon';
import { InsetGroupedList, insetGroupedRowStyles } from '../InsetGroupedList';
import { SheetTopBar } from '../SheetTopBar';
import { StatusPill } from '../StatusPill';
import { SwitchRow } from '../SwitchRow';
import { Text } from '../Text';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import {
  rowKeyForBrand,
  type ImportPill,
  type ListRowKey,
  type LogbookImportBrand,
} from '../../lib/logbook-import/logbook-import-model';
import type { NotifyState } from '../../lib/logbook-import/logbook-import-notify';
import { brandName, pillProps } from './logbook-import-copy';
import { IconTile, LogbookImportPage, logbookImportStyles } from './logbook-import-chrome';
import { LogbookImportBrandArt } from './LogbookImportBrandArt';

export type OnTheirWayPageProps = {
  brand: LogbookImportBrand;
  pill: ImportPill;
  notify: NotifyState;
  onNotifyChange: (next: boolean) => void;
  onAddAnother: () => void;
  onDone: () => void;
  onArtReady?: (row: ListRowKey) => void;
  onArtError?: (error: unknown) => void;
};

/** The copy is running. Done trails the top bar; a notification and a second board are rows. */
export function OnTheirWayPage({
  brand,
  pill,
  notify,
  onNotifyChange,
  onAddAnother,
  onDone,
  onArtReady,
  onArtError,
}: OnTheirWayPageProps) {
  const { t } = useTranslation('settings');
  const { systemColors, brandColors } = useTheme();
  const boardName = brandName(brand);
  return (
    <LogbookImportPage
      testID="import-logbook-on-their-way"
      centred
      topBar={
        <SheetTopBar
          title=""
          trailing={{ label: t('importLogbook.onTheirWay.done'), kind: 'forward', prominent: true, onPress: onDone }}
        />
      }
    >
      <View style={logbookImportStyles.centredHeader}>
        <View style={[styles.badge, { backgroundColor: withAlpha(brandColors.primary, 0.18) }]}>
          <Icon name="transfer" size={34} color={systemColors.accent} />
        </View>
        <Text variant="largeTitle" accessibilityRole="header" style={logbookImportStyles.centredText}>
          {t('importLogbook.onTheirWay.heading', { boardName })}
        </Text>
        <Text variant="body" color={systemColors.secondaryLabel} style={logbookImportStyles.centredText}>
          {brand === 'moonboard' ? t('importLogbook.onTheirWay.bodyMoonBoard') : t('importLogbook.onTheirWay.body')}
        </Text>
      </View>
      <View style={logbookImportStyles.list}>
        <InsetGroupedList>
          <ArtRow
            art={
              <LogbookImportBrandArt
                row={rowKeyForBrand(brand)}
                size="regular"
                onArtReady={onArtReady}
                onArtError={onArtError}
              />
            }
            artSize="regular"
            title={boardName}
            subtitle={t('importLogbook.onTheirWay.startedNow')}
            status={<StatusPill {...pillProps(t, pill)} />}
          />
        </InsetGroupedList>
      </View>
      <View style={logbookImportStyles.list}>
        <InsetGroupedList>
          {notify === 'hidden' ? null : (
            <View style={insetGroupedRowStyles.row}>
              <View style={insetGroupedRowStyles.leading}>
                <IconTile name="notification" />
              </View>
              <View style={styles.switch}>
                <SwitchRow
                  label={t('importLogbook.onTheirWay.notify')}
                  description={t('importLogbook.onTheirWay.notifyDetail')}
                  wrapDescription
                  value={notify === 'on'}
                  disabled={notify === 'on'}
                  onValueChange={onNotifyChange}
                />
              </View>
            </View>
          )}
          <ArtRow
            testID="import-logbook-add-another"
            art={<IconTile name="add" />}
            artSize="regular"
            title={t('importLogbook.onTheirWay.addAnother')}
            subtitle={t('importLogbook.onTheirWay.addAnotherDetail')}
            accessory="chevron"
            onPress={onAddAnother}
          />
        </InsetGroupedList>
      </View>
    </LogbookImportPage>
  );
}

const styles = StyleSheet.create({
  badge: {
    width: 76,
    height: 76,
    borderRadius: 38,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing[2],
  },
  // SwitchRow brings its own 16pt sides; the row already has them.
  switch: {
    flex: 1,
    marginHorizontal: -spacing[4],
  },
});
