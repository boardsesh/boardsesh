import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { Gym } from '@boardsesh/shared-schema';
import { buildDocsUrl } from '@boardsesh/docs-links';
import { GYM_DELETE_HELP_PATH, gymRemovalOffer } from '@boardsesh/directory-moderation';
import { Text } from '../Text';
import { Button } from '../Button';
import { TextAction } from '../TextAction';
import { useTheme } from '../../providers/theme-provider';
import { useToast } from '../../providers/toast-provider';
import { useConfirm } from '../../providers/dialog-provider';
import { useDirectoryReportsEnabled } from '../../providers/feature-flags-provider';
import { useDeleteGym, useGymDeleteState } from '../../lib/graphql/hooks';
import { openExternalUrl } from '../../lib/open-url';
import { useReportProblemHost } from '../report-problem/use-report-problem';
import { useGymRouteStack } from '../gym-page/use-gym-route-stack';
import { spacing } from '../../theme/tokens';

/**
 * The bottom of the gym-edit screen for the gym's owner: Delete gym while
 * nobody else is affected, otherwise Ask us to remove it, which opens Report a
 * problem for the gym (it goes to our team). Renders nothing for anyone else,
 * or until the server has answered (docs/product/gym-board-governance.md,
 * "Deleting a gym").
 */
export function GymRemovalSection({ gym }: { gym: Gym }) {
  const { t, i18n } = useTranslation('boards');
  const { systemColors } = useTheme();
  const router = useRouter();
  const stack = useGymRouteStack();
  const { showToast } = useToast();
  const confirm = useConfirm();
  const reportsEnabled = useDirectoryReportsEnabled();
  const { data: deleteState, refetch } = useGymDeleteState(gym.uuid);
  const deleteGym = useDeleteGym();
  const reportHost = useReportProblemHost();
  const [deleting, setDeleting] = useState(false);

  const offer = gymRemovalOffer(deleteState);
  const language = i18n.resolvedLanguage ?? i18n.language;

  const handleDelete = useCallback(async () => {
    if (deleting) {
      return;
    }
    const confirmed = await confirm({
      title: t('gymDelete.confirmTitle', { gym: gym.name }),
      message: t('gymDelete.confirmBody'),
      confirmLabel: t('gymDelete.confirmAction'),
      cancelLabel: t('gymDelete.cancel'),
      destructive: true,
    });
    if (!confirmed) {
      return;
    }
    setDeleting(true);
    try {
      await deleteGym.mutateAsync(gym.uuid);
      showToast(t('gymDelete.deleted', { gym: gym.name }), 'success');
      // The gym page under this screen is gone too. In the board picker's stack,
      // land on the picker, and in the gym map's on the map; anywhere else, close
      // the stack back to the tabs rather than open a picker the climber never asked for.
      if (stack === 'boards') {
        router.dismissTo('/boards');
      } else if (stack === 'gym-map') {
        router.dismissTo('/gym-map');
      } else {
        router.dismissAll();
      }
    } catch {
      // Someone linked a board or claimed the gym since the screen loaded: the
      // server refuses, and the fresh answer swaps the row for Ask us to remove it.
      showToast(t('gymDelete.error'), 'error');
      setDeleting(false);
      void refetch();
    }
  }, [deleting, confirm, t, gym.name, gym.uuid, deleteGym, showToast, router, stack, refetch]);

  const openHelp = useCallback(() => {
    void openExternalUrl(buildDocsUrl(GYM_DELETE_HELP_PATH, language), 'gym-edit-delete-help');
  }, [language]);

  if (!offer || (offer.kind === 'ask' && !reportsEnabled)) {
    return null;
  }

  const removalHint = () => {
    if (offer.kind === 'delete') {
      return t('gymDelete.deleteHint');
    }
    if (offer.blocker === 'OTHER_BOARDS') {
      return t('gymDelete.blockedOtherBoards');
    }
    return t('gymDelete.blockedClaimed');
  };
  return (
    <View style={styles.section}>
      <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.sectionLabel}>
        {t('gymDelete.section')}
      </Text>
      <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.description}>
        {removalHint()}
      </Text>
      {offer.kind === 'delete' ? (
        <Button
          title={t('gymDelete.delete')}
          role="destructive"
          variant="outlined"
          loading={deleting}
          disabled={deleting}
          onPress={() => void handleDelete()}
          testID="gym-delete-button"
        />
      ) : (
        <Button
          title={t('gymDelete.ask')}
          variant="outlined"
          onPress={() => reportHost.openReport({ kind: 'gym', gym })}
          testID="gym-delete-ask-button"
        />
      )}
      <View style={styles.help}>
        <TextAction label={t('gymDelete.help')} onPress={openHelp} />
      </View>
      {reportHost.sheet}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    marginTop: spacing[6],
    marginBottom: spacing[6],
  },
  sectionLabel: {
    marginBottom: spacing[1],
    textTransform: 'uppercase',
  },
  description: {
    marginBottom: spacing[3],
  },
  help: {
    marginTop: spacing[3],
    alignItems: 'flex-start',
  },
});
