import { memo, useCallback, useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { GymNotice } from '../../lib/gym-notices/gym-notice-requests';
import { useGymPageNotice } from '../../lib/gym-notices/use-gym-notice';
import { spacing } from '../../theme/tokens';
import { GymNoticeCard } from '../gym-notice/GymNoticeCard';
import { useGymNoticeActions } from '../gym-notice/use-gym-notice-actions';
import { SHELF_SECTION_GAP } from '../ShelfHeader';

export type GymPageNoticeActions = {
  onReport: (notice: GymNotice) => void;
  onRemove: (notice: GymNotice) => void;
};

/** The gym's notice on its page, as Home shows it. */
export const GymPageNoticeSection = memo(function GymPageNoticeSection({
  notice,
  onReport,
  onRemove,
}: GymPageNoticeActions & { notice: GymNotice }) {
  return (
    <View style={styles.section} testID="gym-page-notice">
      <GymNoticeCard notice={notice} onReport={onReport} onRemove={onRemove} />
    </View>
  );
});

/** The notice on the gym page: the read, whether this viewer may post one, and its ⋯. Render `sheets` always. */
export function useGymPageNoticeSection(
  { uuid, name }: { uuid: string; name: string },
  { viewerId, identityResolved }: { viewerId: string | undefined; identityResolved: boolean },
): {
  notice: GymNotice | null;
  canPost: boolean;
  actions: GymPageNoticeActions;
  sheets: ReactNode;
  refetch: () => void;
} {
  const { data, refetch } = useGymPageNotice(uuid, { enabled: identityResolved, viewerId: viewerId ?? null });
  const { onReport, onRemove, sheets } = useGymNoticeActions(name);
  return {
    notice: data?.notice ?? null,
    canPost: data?.canPost ?? false,
    actions: useMemo(() => ({ onReport, onRemove }), [onReport, onRemove]),
    sheets,
    // `refetch` runs on a disabled query too, and would ask as nobody.
    refetch: useCallback(() => {
      if (identityResolved) {
        void refetch();
      }
    }, [identityResolved, refetch]),
  };
}

const styles = StyleSheet.create({ section: { paddingHorizontal: spacing[4], paddingBottom: SHELF_SECTION_GAP } });
