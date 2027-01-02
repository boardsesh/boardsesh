import { memo, useCallback, useMemo, type ComponentType } from 'react';
import { StyleSheet, View, type FlatListProps } from 'react-native';
import { useTranslation } from 'react-i18next';
import { PostHogMaskView } from 'posthog-react-native';
import { BottomSheetFlatList } from '@expo/ui/community/bottom-sheet';
import { useWindowBottomInset } from '../../hooks/use-window-bottom-inset';
import { classifyRssiStrength } from '../../lib/ble/rssi-strength';
import type { HeardDevice } from '../../lib/gym-beacons/heard-devices';
import type { ListeningStatus } from '../../lib/gym-beacons/use-device-listening';
import { hapticLight } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { ArtRow } from '../ArtRow';
import { Button } from '../Button';
import { InsetGroupedCell } from '../gym-page/InsetGroupedCell';
import { groupedCellPosition, type GroupedCellPosition } from '../gym-page/gym-page-view-model';
import { Icon } from '../Icon';
import { StatusPill } from '../StatusPill';
import { Text } from '../Text';
import { deviceIcon, useDeviceTitle, useStrengthWords } from './beacon-words';
import { isListeningBlock } from './GymBeaconsView';
import { ListeningBlockNotice } from './ListeningBlockNotice';

type DeviceCell = { device: HeardDevice; position: GroupedCellPosition };
const DeviceList = BottomSheetFlatList as ComponentType<FlatListProps<DeviceCell>>;
const cellKey = ({ device }: DeviceCell) => device.key;

export type BeaconListenStepProps = {
  status: ListeningStatus;
  /** In the order they are drawn. */
  devices: readonly HeardDevice[];
  /** `beaconKey` of what the gym has already. */
  registered: ReadonlySet<string>;
  /** This Android build drops beacons before the app sees them. */
  hidesBeacons: boolean;
  onPick: (device: HeardDevice) => void;
  onNewBeacon: () => void;
  onListen: () => void;
};

/** What the phone hears around it, closest first, to pick one from. */
export const BeaconListenStep = memo(function BeaconListenStep({
  status,
  devices,
  registered,
  hidesBeacons,
  onPick,
  onNewBeacon,
  onListen,
}: BeaconListenStepProps) {
  const { t } = useTranslation('boards');
  const bottomInset = useWindowBottomInset();
  const cells = useMemo<DeviceCell[]>(
    () => devices.map((device, index) => ({ device, position: groupedCellPosition(index, devices.length) })),
    [devices],
  );
  const renderDevice = useCallback<NonNullable<FlatListProps<DeviceCell>['renderItem']>>(
    ({ item: { device, position } }) => (
      <HeardDeviceRow device={device} position={position} isAdded={registered.has(device.key)} onPick={onPick} />
    ),
    [registered, onPick],
  );
  const content = useMemo(() => ({ paddingBottom: bottomInset + spacing[4] }), [bottomInset]);
  return (
    <PostHogMaskView style={styles.list}>
      <DeviceList
        style={styles.list}
        contentContainerStyle={content}
        data={cells}
        extraData={registered}
        keyExtractor={cellKey}
        renderItem={renderDevice}
        ListHeaderComponent={
          <View style={styles.header}>
            <Text variant="subheadline" tone="secondary">
              {t('mobile.gymBeacons.listen.hint')}
            </Text>
            {hidesBeacons ? (
              <Text variant="subheadline" tone="secondary">
                {t('mobile.gymBeacons.listen.android')}
              </Text>
            ) : null}
            <View style={styles.actions}>
              {status === 'listening' ? (
                <View style={styles.listening}>
                  <ActivityIndicator />
                  <Text variant="subheadline" tone="secondary">
                    {t('mobile.gymBeacons.listen.listening')}
                  </Text>
                </View>
              ) : null}
              {status === 'over' || status === 'stopped' ? (
                <Button
                  title={t('mobile.gymBeacons.listen.again')}
                  variant="tonal"
                  size="small"
                  onPress={onListen}
                  testID="gym-beacon-listen-again"
                />
              ) : null}
              <View style={styles.newBeacon}>
                <Button
                  title={t('mobile.gymBeacons.newId.start')}
                  variant="text"
                  size="small"
                  onPress={onNewBeacon}
                  testID="gym-beacon-new-id"
                />
              </View>
            </View>
          </View>
        }
        ListFooterComponent={
          <View style={styles.footer}>
            {isListeningBlock(status) ? <ListeningBlockNotice block={status} onRetry={onListen} /> : null}
            {status === 'over' && devices.length === 0 ? (
              <Text variant="subheadline" tone="secondary" style={styles.centered}>
                {t('mobile.gymBeacons.listen.none')}
              </Text>
            ) : null}
          </View>
        }
      />
    </PostHogMaskView>
  );
});

type HeardDeviceRowProps = DeviceCell & { isAdded: boolean; onPick: (device: HeardDevice) => void };

/** Every redraw brings new objects, twice a second. The signal only shows as one of three words. */
const isDrawnTheSame = (before: HeardDeviceRowProps, after: HeardDeviceRowProps): boolean =>
  before.device.key === after.device.key &&
  before.device.deviceName === after.device.deviceName &&
  classifyRssiStrength(before.device.rssi) === classifyRssiStrength(after.device.rssi) &&
  before.position === after.position &&
  before.isAdded === after.isAdded &&
  before.onPick === after.onPick;

const HeardDeviceRow = memo(function HeardDeviceRow({ device, position, isAdded, onPick }: HeardDeviceRowProps) {
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  const title = useDeviceTitle()(device);
  const strength = useStrengthWords()[classifyRssiStrength(device.rssi)];
  const icon = deviceIcon(title);
  const art = useMemo(
    () => <Icon name={icon} size={22} color={systemColors.secondaryLabel} />,
    [icon, systemColors.secondaryLabel],
  );
  const pick = () => {
    hapticLight();
    onPick(device);
  };
  return (
    <InsetGroupedCell position={position} separatorInset="compact">
      <ArtRow
        art={art}
        artSize="compact"
        title={title}
        titleVariant="body"
        subtitle={strength}
        status={isAdded ? <StatusPill label={t('mobile.gymBeacons.listen.added')} /> : undefined}
        accessory={isAdded ? undefined : 'chevron'}
        onPress={isAdded ? undefined : pick}
        testID={`gym-beacon-heard-${device.key}`}
      />
    </InsetGroupedCell>
  );
}, isDrawnTheSame);

const styles = StyleSheet.create({
  list: { flex: 1 },
  header: { gap: spacing[2], paddingHorizontal: spacing[4], paddingVertical: spacing[3] },
  // In the header: a gym can have more devices around than fit on the screen.
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing[2] },
  newBeacon: { marginStart: 'auto' },
  footer: { alignItems: 'center', gap: spacing[3], padding: spacing[4] },
  listening: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  centered: { textAlign: 'center' },
});
