import { useCallback, useRef, useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useOfflineQueryState } from '../../hooks/use-offline-query-state';
import { announceQueued } from '../../lib/announce-queued';
import { useConnectivity } from '../../lib/connectivity/use-connectivity';
import { unblock } from '../../lib/user-blocks/blocked-users';
import type { BlockTrouble } from '../../lib/user-blocks/block-trouble';
import { useBlockedUsers } from '../../lib/user-blocks/use-blocked-users';
import type { BlockedUser } from '../../lib/user-blocks/user-block-requests';
import { useTheme } from '../../providers/theme-provider';
import { ActivityIndicator } from '../ActivityIndicator';
import { OfflineState } from '../OfflineState';
import { peoplePage } from '../privacy/PeopleCard';
import { BlockedClimbersView } from './BlockedClimbersView';

/** Settings › Privacy › Blocked climbers. */
export function BlockedClimbersScreen() {
  const { t } = useTranslation('settings');
  const { systemColors } = useTheme();
  const { effectiveOffline } = useConnectivity();
  const client = useQueryClient();
  // Another phone of theirs can have changed it since the last visit.
  const blocked = useBlockedUsers({ refetchOnMount: 'always' });
  const { data: climbers, refetch } = blocked;
  const offline = useOfflineQueryState(blocked);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [trouble, setTrouble] = useState<BlockTrouble | null>(null);
  const isBusy = useRef(false);

  const lift = async ({ id, displayName }: BlockedUser) => {
    if (isBusy.current) {
      return;
    }
    isBusy.current = true;
    setTrouble(null);
    setBusyId(id);
    const problem = await unblock(client, id);
    isBusy.current = false;
    setBusyId(null);
    setTrouble(problem);
    if (problem === null) {
      // The row is gone, and with it what a screen reader was on.
      const name = displayName?.trim();
      announceQueued(name ? t('block.unblocked', { name }) : t('block.unblockedUnknown'));
    }
  };
  const latest = useRef(lift);
  latest.current = lift;
  const onUnblock = useCallback((climber: BlockedUser) => void latest.current(climber), []);

  const page = () => {
    if (climbers) {
      return (
        <BlockedClimbersView
          climbers={climbers}
          isOffline={effectiveOffline}
          busyId={busyId}
          trouble={trouble}
          onUnblock={onUnblock}
        />
      );
    }
    const style = [peoplePage.page, { backgroundColor: systemColors.groupedBackground }];
    return offline.isBlocked && offline.reason ? (
      <View style={style}>
        <OfflineState reason={offline.reason} onRetry={() => void refetch()} />
      </View>
    ) : (
      <View style={[style, peoplePage.centered]}>
        <ActivityIndicator />
      </View>
    );
  };
  return (
    <>
      <Stack.Screen options={{ title: t('block.listTitle') }} />
      {page()}
    </>
  );
}
