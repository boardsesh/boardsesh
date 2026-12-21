// "New here?" on the gym page (epic #8915): the read, who sees what, every
// tap, and the section the page's list draws. The shelf itself is
// `GymPicksShelf`, shared with Climbs.

import { memo, useCallback, useMemo } from 'react';
import { StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { GymPickRow } from '@boardsesh/graphql/operations';
import { useGymPicks } from '../../lib/graphql/hooks/use-gym-picks';
import { useGymPicksDismissed } from '../../lib/gym-picks/gym-picks-dismissed';
import { useGymPicksEditingEnabled, useGymPicksEnabled } from '../../lib/gym-picks/gym-picks-flags';
import { useOpenGymPick } from '../../lib/gym-picks/use-open-gym-pick';
import { hapticSelection } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { useToast } from '../../providers/toast-provider';
import { spacing } from '../../theme/tokens';
import { GymPicksShelf } from '../gym-picks/GymPicksShelf';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { TextAction } from '../TextAction';
import { gymPicksSectionFor, type GymPicksSection } from './gym-picks-section';
import { gymPicksHref, type GymPageStack } from './gym-page-route';

export type GymPagePicksProps = {
  picks: readonly GymPickRow[];
  gymName: string;
  onOpenPick: (pick: GymPickRow, position: number) => void;
  /** Staff: the editor on the gym's picks. */
  onEdit: () => void;
  /** Staff: the editor's add sheet. */
  onAdd: () => void;
  /** Climbers: hide the shelf for this gym. */
  onDismiss: () => void;
};

/**
 * "New here?" on the gym page, under the name block: the gym's picks on 160pt
 * cards. Climbers read who chose them and get a ✕; staff read who sees them,
 * and with the `gym-picks` flag get Edit and a + card at the end.
 */
export const GymPagePicksSection = memo(function GymPagePicksSection({
  section,
  picks,
  gymName,
  onOpenPick,
  onEdit,
  onAdd,
  onDismiss,
}: GymPagePicksProps & { section: GymPicksSection }) {
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  const isStaff = section.mode === 'staff';
  const authoring = section.mode === 'staff' && section.authoring;

  const headerAction = useMemo(() => {
    if (isStaff) {
      // Nothing to edit yet: the + card is the way in.
      return authoring && picks.length > 0 ? (
        <TextAction label={t('mobile.gymPicks.edit')} onPress={onEdit} reach="up" testID="gym-picks-edit" />
      ) : null;
    }
    return (
      <PressableSurface
        onPress={onDismiss}
        accessibilityRole="button"
        accessibilityLabel={t('mobile.gymPicks.dismissAria')}
        hitSlop={14}
        style={styles.close}
        testID="gym-picks-dismiss"
      >
        <Icon name="close" size={16} color={systemColors.secondaryLabel} />
      </PressableSurface>
    );
  }, [isStaff, authoring, picks.length, onEdit, onDismiss, systemColors.secondaryLabel, t]);

  return (
    <GymPicksShelf
      picks={picks}
      size="large"
      title={t('mobile.gymPicks.title')}
      caption={isStaff ? t('mobile.gymPicks.captionStaff') : t('mobile.gymPicks.captionClimber', { gym: gymName })}
      headerAction={headerAction}
      onOpenPick={onOpenPick}
      onAddPick={authoring ? onAdd : undefined}
      testID="gym-picks-section"
    />
  );
});

export type GymPagePicks = {
  /** Null leaves "New here?" off the page. */
  section: GymPicksSection | null;
  /** What the section draws with; one object, so its cell re-renders only when a pick changes. */
  props: GymPagePicksProps;
  /** The ⋯ menu's "Show New here? lists": only while this climber has hidden a shelf with picks in it. */
  restore: (() => void) | undefined;
  refetch: () => void;
};

/** "New here?" on the gym page: the read, who sees what, and every tap. */
export function useGymPagePicks({
  gymUuid,
  gymName,
  isStaff,
  viewerId,
  identityResolved,
  stack,
}: {
  gymUuid: string;
  gymName: string;
  /** `gym.canEdit`. */
  isStaff: boolean;
  viewerId: string | undefined;
  /** `isGymViewerResolved`: the read waits for it, so a signed-in climber fetches once, under their id. */
  identityResolved: boolean;
  stack: GymPageStack;
}): GymPagePicks {
  const router = useRouter();
  const { t } = useTranslation('boards');
  const { showToast } = useToast();
  const enabled = useGymPicksEnabled();
  const canAuthor = useGymPicksEditingEnabled();
  const readEnabled = enabled && identityResolved;
  const { picks, loaded, refetch } = useGymPicks(gymUuid, {
    enabled: readEnabled,
    viewerId: viewerId ?? null,
  });
  const { dismissed, dismiss, restore } = useGymPicksDismissed(gymUuid);

  const section = useMemo(
    () => gymPicksSectionFor({ pickCount: picks.length, isStaff, canAuthor, enabled, loaded, dismissed }),
    [picks.length, isStaff, canAuthor, enabled, loaded, dismissed],
  );

  const openPick = useOpenGymPick({ surface: 'gym_page', stack });
  const onOpenPick = useCallback(
    (pick: GymPickRow, position: number) => openPick({ board: pick.board, playlistUuid: pick.playlist.uuid }, position),
    [openPick],
  );
  const onEdit = useCallback(() => {
    hapticSelection();
    router.push(gymPicksHref(gymUuid, stack));
  }, [router, gymUuid, stack]);
  const onAdd = useCallback(() => {
    router.push(gymPicksHref(gymUuid, stack, { add: true }));
  }, [router, gymUuid, stack]);
  const onDismiss = useCallback(() => {
    hapticSelection();
    dismiss();
    showToast(t('mobile.gymPicks.hiddenToast'));
  }, [dismiss, showToast, t]);

  const props = useMemo<GymPagePicksProps>(
    () => ({ picks, gymName, onOpenPick, onEdit, onAdd, onDismiss }),
    [picks, gymName, onOpenPick, onEdit, onAdd, onDismiss],
  );
  const canRestore = enabled && !isStaff && dismissed && picks.length > 0;
  // `refetch` runs even on a disabled query, so pull-to-refresh asks only when
  // the read itself may run: never with the kill switch on, nor as nobody.
  const refetchPicks = useCallback(() => {
    if (readEnabled) {
      void refetch();
    }
  }, [readEnabled, refetch]);
  return { section, props, restore: canRestore ? restore : undefined, refetch: refetchPicks };
}

const styles = StyleSheet.create({
  close: { padding: spacing[1] },
});
