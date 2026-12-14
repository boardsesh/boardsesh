import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator } from '../ActivityIndicator';
import { ArtRow } from '../ArtRow';
import { InsetGroupedList, insetGroupedRowStyles } from '../InsetGroupedList';
import { SheetTopBar, type SheetTopBarTrailing } from '../SheetTopBar';
import { Text } from '../Text';
import { useTheme } from '../../providers/theme-provider';
import type { AuroraImportBrand } from '../../lib/logbook-import/logbook-import-model';
import type { AuroraFileImportPhase } from '../../lib/logbook-import/use-aurora-file-import';
import { brandName } from './logbook-import-copy';
import { IconTile, ListFootnote, LogbookImportPage, TrustLine, logbookImportStyles } from './logbook-import-chrome';

export type LogbookFilePageProps = {
  brand: AuroraImportBrand;
  phase: AuroraFileImportPhase;
  /** Kilter's old app: open the email that asks Aurora for the file. Absent where we have no such email. */
  onAskForFile?: () => void;
  onPickFile: () => void;
  onImport: () => void;
  onBack: () => void;
  onDone: () => void;
};

/**
 * Bring an Aurora export file over once: ask for it, open it, check the counts,
 * then import with the real step labels streaming in.
 */
export function LogbookFilePage({
  brand,
  phase,
  onAskForFile,
  onPickFile,
  onImport,
  onBack,
  onDone,
}: LogbookFilePageProps) {
  const { t } = useTranslation('settings');
  const { systemColors } = useTheme();
  const boardName = brandName(brand);
  const importing = phase.kind === 'importing';
  const resolveTrailing = (): SheetTopBarTrailing | undefined => {
    if (phase.kind === 'complete') {
      return { label: t('importLogbook.onTheirWay.done'), kind: 'forward', prominent: true, onPress: onDone };
    }
    if (phase.kind === 'preview' || importing) {
      return {
        label: t('importLogbook.file.import'),
        kind: 'send',
        prominent: true,
        onPress: onImport,
        loading: importing,
      };
    }
    return undefined;
  };
  const resolveHeading = () =>
    phase.kind === 'complete'
      ? t('importLogbook.file.completeTitle', { boardName })
      : t('importLogbook.file.heading', { boardName });
  const resolveBody = () => {
    if (phase.kind === 'complete') {
      return phase.partial
        ? t('importLogbook.file.partial')
        : t('importLogbook.file.completeBody', { count: phase.imported });
    }
    return onAskForFile ? t('importLogbook.file.body') : t('importLogbook.file.bodyNoRequest', { boardName });
  };
  const showRows = phase.kind !== 'importing' && phase.kind !== 'complete';
  return (
    <LogbookImportPage
      testID="import-logbook-file"
      topBar={
        <SheetTopBar
          title={boardName}
          leading={{ kind: 'back', onPress: onBack, disabled: importing }}
          trailing={resolveTrailing()}
        />
      }
    >
      <View style={logbookImportStyles.header}>
        <Text variant="title1" accessibilityRole="header">
          {resolveHeading()}
        </Text>
        <Text variant="body" color={systemColors.secondaryLabel}>
          {resolveBody()}
        </Text>
      </View>
      {phase.kind === 'preview' ? (
        <View style={logbookImportStyles.list}>
          <InsetGroupedList separatorInset="gutter">
            {[
              t('importLogbook.file.sends', { count: phase.preview.ascents }),
              t('importLogbook.file.attempts', { count: phase.preview.attempts }),
              t('importLogbook.file.circuits', { count: phase.preview.circuits }),
              t('importLogbook.file.draftClimbs', { count: phase.preview.climbs }),
            ].map((line) => (
              <View key={line} style={insetGroupedRowStyles.row}>
                <Text variant="body">{line}</Text>
              </View>
            ))}
          </InsetGroupedList>
          {phase.warning ? <ListFootnote>{phase.warning}</ListFootnote> : null}
        </View>
      ) : null}
      {importing ? (
        <View style={logbookImportStyles.centredHeader} accessibilityLiveRegion="polite">
          <ActivityIndicator size="large" />
          <Text variant="headline" style={logbookImportStyles.centredText}>
            {phase.stepLabel ?? t('importLogbook.file.starting')}
          </Text>
        </View>
      ) : null}
      {phase.kind === 'preview' || importing ? (
        <TrustLine icon="info">{t('importLogbook.file.keepOpen')}</TrustLine>
      ) : null}
      {phase.kind === 'error' ? (
        <TrustLine icon="error" tone="error">
          {phase.message}
        </TrustLine>
      ) : null}
      {showRows ? (
        <View style={logbookImportStyles.list}>
          <InsetGroupedList>
            {onAskForFile ? (
              <ArtRow
                testID="import-logbook-ask-file"
                art={<IconTile name="mail" />}
                artSize="regular"
                title={t('importLogbook.file.ask')}
                subtitle={t('importLogbook.file.askDetail')}
                accessory="chevron"
                onPress={onAskForFile}
              />
            ) : null}
            <ArtRow
              testID="import-logbook-open-file"
              art={phase.kind === 'reading' ? <ActivityIndicator /> : <IconTile name="doc.text" />}
              artSize="regular"
              title={phase.kind === 'preview' ? t('importLogbook.file.pickAnother') : t('importLogbook.file.open')}
              subtitle={t('importLogbook.file.openDetail')}
              accessory="chevron"
              onPress={phase.kind === 'reading' ? undefined : onPickFile}
            />
          </InsetGroupedList>
        </View>
      ) : null}
    </LogbookImportPage>
  );
}
