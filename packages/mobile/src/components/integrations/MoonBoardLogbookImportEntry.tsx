import { memo, useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Button } from '../Button';
import { StatusPill } from '../StatusPill';
import { useAuth } from '../../providers/auth-provider';
import {
  moonBoardLogbookImportEntryCopy,
  type MoonBoardLogbookImportEntryCopy,
} from '../../lib/moonboard-import/moonboard-import-flow';
import { useMoonBoardImportStatus } from '../../lib/moonboard-import/use-moonboard-import-status';
import { spacing } from '../../theme/tokens';

// Literal keys, so the orphan check can find every one.
function entryButtonLabel(t: TFunction<'settings'>, button: MoonBoardLogbookImportEntryCopy['button']): string {
  switch (button) {
    case 'start':
      return t('aurora.moonboard.logbookImport.card.start');
    case 'request':
      return t('aurora.moonboard.logbookImport.card.request');
    case 'progress':
      return t('aurora.moonboard.logbookImport.card.progress');
    case 'manage':
      return t('aurora.moonboard.logbookImport.card.manage');
  }
}

function entryPillLabel(
  t: TFunction<'settings'>,
  key: NonNullable<MoonBoardLogbookImportEntryCopy['pill']>['key'],
): string {
  switch (key) {
    case 'connected':
      return t('aurora.moonboard.logbookImport.card.status.connected');
    case 'copying':
      return t('aurora.moonboard.logbookImport.card.status.copying');
    case 'copied':
      return t('aurora.moonboard.logbookImport.card.status.copied');
    case 'stopped':
      return t('aurora.moonboard.logbookImport.card.status.stopped');
  }
}

/**
 * The MoonBoard card's way into "Bring your MoonBoard logbook, favorites and lists over", for a
 * climber who said "Not now" to the invite or never saw it. Shown only while
 * `moonboard-logbook-import` is on; it stands where "Request your data" (the
 * email to Moon Climbing) stood.
 */
export const MoonBoardLogbookImportEntry = memo(function MoonBoardLogbookImportEntry() {
  const { t } = useTranslation('settings');
  const { isAuthenticated } = useAuth();
  const { data: status } = useMoonBoardImportStatus({ enabled: isAuthenticated });
  const { pill, button } = moonBoardLogbookImportEntryCopy(status);
  const open = useCallback(() => {
    router.push({ pathname: '/moonboard-import', params: { source: 'settings' } });
  }, []);

  return (
    <View style={styles.row}>
      <Button
        testID="moonboard-logbook-import-entry"
        title={entryButtonLabel(t, button)}
        variant="filled"
        size="small"
        onPress={open}
      />
      {pill ? <StatusPill label={entryPillLabel(t, pill.key)} tone={pill.tone} /> : null}
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing[2],
    marginTop: spacing[3],
  },
});
