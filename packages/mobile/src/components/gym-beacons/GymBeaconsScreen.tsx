import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useHeaderActions } from '../../hooks/use-header-actions';
import { useIsOffline } from '../../hooks/use-is-offline';
import { useOfflineQueryState } from '../../hooks/use-offline-query-state';
import { useStackScreenOptions } from '../../hooks/use-stack-screen-options';
import { useViewerUserId } from '../../hooks/use-viewer-user-id';
import { useGymBoards } from '../../lib/graphql/hooks/use-gym-boards';
import type { GymBeacon } from '../../lib/gym-beacons/gym-beacon-requests';
import { gymBeaconTrouble } from '../../lib/gym-beacons/gym-beacon-trouble';
import { beaconKey } from '../../lib/gym-beacons/heard-devices';
import { useDeviceListening } from '../../lib/gym-beacons/use-device-listening';
import {
  useChangeGymBeacons,
  useGymBeacons,
  useGymBeaconsEnabled,
  type GymBeaconChange,
} from '../../lib/gym-beacons/use-gym-beacons';
import { useSprayLabelOptions } from '../../lib/spray/use-spray-label-options';
import { useAuth } from '../../providers/auth-provider';
import { useConfirm } from '../../providers/dialog-provider';
import { useTheme } from '../../providers/theme-provider';
import { ActivityIndicator } from '../ActivityIndicator';
import { EmptyState } from '../EmptyState';
import { gymBoardsToItems } from '../gym-page/gym-board-items';
import { OfflineState } from '../OfflineState';
import { useDeviceTitle, type BeaconChangeTrouble } from './beacon-words';
import { GymBeaconSheet, type GymBeaconTarget } from './GymBeaconSheet';
import { GymBeaconsView } from './GymBeaconsView';

/** Where a gym's staff register the Bluetooth devices that tell the app which gym and board a climber is at. */
export function GymBeaconsScreen({ gymUuid }: { gymUuid: string }) {
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  const screenOptions = useStackScreenOptions();
  const { isAuthenticated, isLoading } = useAuth();
  const viewerId = useViewerUserId();
  const isEnabled = useGymBeaconsEnabled();
  const isSignedOut = !isLoading && !isAuthenticated;
  return (
    <View style={[styles.page, { backgroundColor: systemColors.background }]}>
      <Stack.Screen options={{ ...screenOptions, title: t('mobile.gymBeacons.title'), headerShown: true }} />
      {gymUuid === '' || !isEnabled || isSignedOut ? (
        <Closed />
      ) : (
        <BeaconsForViewer key={`${gymUuid}:${viewerId}`} gymUuid={gymUuid} viewerId={viewerId} />
      )}
    </View>
  );
}

function Closed() {
  const { t } = useTranslation('boards');
  return (
    <EmptyState
      size="screen"
      icon="lock"
      title={t('mobile.gymBeacons.closed.title')}
      body={t('mobile.gymBeacons.closed.body')}
    />
  );
}

function BeaconsForViewer({ gymUuid, viewerId }: { gymUuid: string; viewerId: string | null }) {
  const query = useGymBeacons(gymUuid, { viewerId });
  const { data, refetch } = query;
  const offline = useOfflineQueryState(query);
  if (data) {
    return data.canManage ? <Beacons gymUuid={gymUuid} viewerId={viewerId} beacons={data.beacons} /> : <Closed />;
  }
  if (offline.isBlocked && offline.reason) {
    return <OfflineState reason={offline.reason} onRetry={() => void refetch()} />;
  }
  return (
    <View style={styles.loading}>
      <ActivityIndicator size="large" />
    </View>
  );
}

function Beacons({
  gymUuid,
  viewerId,
  beacons,
}: {
  gymUuid: string;
  viewerId: string | null;
  beacons: readonly GymBeacon[];
}) {
  const { t } = useTranslation('boards');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  const isOffline = useIsOffline();
  const deviceTitle = useDeviceTitle();
  const change = useChangeGymBeacons(gymUuid, { viewerId });
  const check = useDeviceListening();
  const [target, setTarget] = useState<GymBeaconTarget | null>(null);
  const [trouble, setTrouble] = useState<BeaconChangeTrouble | null>(null);
  const { mutate, isPending: isSaving } = change;
  const { status, heard, listen, stop } = check;

  const labelOptions = useSprayLabelOptions('within-gym');
  const { data: gymBoards } = useGymBoards(gymUuid);
  // A device can't stand by a board that climbers don't see here: the server refuses it.
  const boards = useMemo(
    () =>
      gymBoardsToItems(
        (gymBoards ?? []).filter((board) => board.isPublic && !board.isUnlisted),
        { gymName: gymBoards?.[0]?.gymName ?? '', labelOptions },
      ),
    [gymBoards, labelOptions],
  );
  const registered = useMemo(
    () => new Set(beacons.map(({ kind, identity }) => beaconKey(kind === 'NAME' ? 'name' : 'eddystone', identity))),
    [beacons],
  );
  const heardKeys = useMemo(() => new Set(heard.map(({ key }) => key)), [heard]);

  const open = useCallback(
    (next: GymBeaconTarget) => {
      // The sheet listens for itself, and the radio has one scan.
      stop();
      setTrouble(null);
      setTarget(next);
    },
    [stop],
  );
  const close = useCallback(() => {
    setTarget(null);
    setTrouble(null);
  }, []);
  const save = useCallback(
    (next: GymBeaconChange) => {
      if (isOffline) {
        setTrouble('offline');
        return;
      }
      setTrouble(null);
      // Removing has no sheet of its own to close.
      const onSuccess = next.do === 'remove' ? undefined : close;
      mutate(next, { onSuccess, onError: (error) => setTrouble(gymBeaconTrouble(error)) });
    },
    [isOffline, mutate, close],
  );
  const move = useCallback((beacon: GymBeacon) => open({ kind: 'move', beacon }), [open]);
  const remove = useCallback(
    async (beacon: GymBeacon) => {
      const isSure = await confirm({
        title: t('mobile.gymBeacons.removeConfirm.title', { device: deviceTitle(beacon) }),
        message: t('mobile.gymBeacons.removeConfirm.body'),
        confirmLabel: t('mobile.gymBeacons.remove'),
        cancelLabel: common('actions.cancel'),
        destructive: true,
      });
      if (isSure) {
        save({ do: 'remove', uuid: beacon.uuid });
      }
    },
    [confirm, t, common, deviceTitle, save],
  );

  useHeaderActions({
    trailing: {
      label: t('mobile.gymBeacons.add'),
      kind: 'forward',
      onPress: () => open({ kind: 'add' }),
      disabled: isSaving,
    },
    clearOnUnmount: true,
  });

  return (
    <>
      <GymBeaconsView
        beacons={beacons}
        status={status}
        heardKeys={heardKeys}
        trouble={target ? null : trouble}
        isSaving={isSaving}
        onCheck={listen}
        onMove={move}
        onRemove={remove}
      />
      {target ? (
        <GymBeaconSheet
          target={target}
          gymUuid={gymUuid}
          boards={boards}
          registered={registered}
          isSaving={isSaving}
          trouble={trouble}
          onSave={save}
          onClose={close}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
