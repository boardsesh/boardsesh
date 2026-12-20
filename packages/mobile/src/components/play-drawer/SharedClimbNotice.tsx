import { useEffect, useRef } from 'react';
import { GET_CLIMB, type GetClimbQueryResponse } from '@boardsesh/graphql/operations';
import { offlineAwareRequest } from '../../lib/graphql/offline-request';
import { fitsSharedClimb } from '../../lib/boards/shared-climb';
import { useToast } from '../../providers/toast-provider';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { Climb } from '@boardsesh/shared-schema';
import { climbToQueueItem } from '../../lib/climb-to-queue-item';
import { useDrawerHost, type BoardConfig } from '../../providers/drawer-host-provider';
import { spacing } from '../../theme/tokens';
import { Text } from '../Text';
import { SharedClimbSuggestions } from './SharedClimbSuggestions';

export function SharedClimbNotice({ climb, activeBoard }: { climb: Climb; activeBoard: BoardConfig }) {
  const { t } = useTranslation('session');
  const { openPlayDrawer } = useDrawerHost();
  const { showToast } = useToast();
  const selection = useRef(0);
  useEffect(
    () => () => {
      selection.current += 1;
    },
    [climb.uuid, activeBoard],
  );
  const select = async (candidate: Climb) => {
    const attempt = ++selection.current;
    let alternative = candidate;
    if (activeBoard.boardName === 'quantum') {
      // Similarity rows omit the controller route ID. Only a full detail
      // fetched for this wall can safely activate a Quantum alternative.
      const result = await offlineAwareRequest<GetClimbQueryResponse>(GET_CLIMB, {
        ...activeBoard,
        climbUuid: candidate.uuid,
      }).catch(() => null);
      if (selection.current !== attempt) {
        return;
      }
      const resolved = result?.climb;
      if (
        !resolved?.controllerRouteUuid ||
        resolved.uuid !== candidate.uuid ||
        !fitsSharedClimb(resolved, activeBoard)
      ) {
        showToast(t('mobile.boardPresence.actionFailed'), 'error');
        return;
      }
      alternative = resolved;
    }
    openPlayDrawer(alternative, {
      sharedClimb: true,
      previewQueueItem: climbToQueueItem(alternative),
      boardConfig: activeBoard,
    });
  };
  const sameLayout = climb.boardType === activeBoard.boardName && climb.layoutId === activeBoard.layoutId;
  return (
    <View style={styles.notice}>
      <Text variant="subheadline">
        {sameLayout ? t('playView.sharedClimb.missingHolds') : t('playView.sharedClimb.otherLayout')}
      </Text>
      {sameLayout && (
        <SharedClimbSuggestions
          climb={climb}
          activeBoard={activeBoard}
          onSelect={(candidate) => void select(candidate)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { paddingHorizontal: spacing[4], paddingVertical: spacing[2], gap: spacing[4] },
});
