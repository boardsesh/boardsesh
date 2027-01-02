import { useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { createBoardseshBeaconUid } from '@boardsesh/gym-beacons';
import type { ComponentStory, StoryModule } from '../../dev/stories/types';
import type { GymBeacon } from '../../lib/gym-beacons/gym-beacon-requests';
import { beaconKey, type HeardDevice } from '../../lib/gym-beacons/heard-devices';
import type { DiscoveryBoardItem } from '../board-discovery/BoardDiscoveryCardView';
import { ModalSheet } from '../ModalSheet';
import { MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { SheetTopBar } from '../SheetTopBar';
import { BeaconListenStep, type BeaconListenStepProps } from './BeaconListenStep';
import { BeaconNewIdStep } from './BeaconNewIdStep';
import { BeaconPlaceStep, RECEPTION, type BeaconPlace } from './BeaconPlaceStep';
import { GymBeaconsView, type GymBeaconsViewProps } from './GymBeaconsView';

// Where a gym's staff register the Bluetooth devices that tell the app where a climber is. A simulator has no
// Bluetooth, so what the phone hears is made up. "Add" is in the route's own bar.

const noop = () => {};
const uid = (last: number) => createBoardseshBeaconUid(() => Uint8Array.from([0x7c, 0x21, 0xe4, 0x90, 0x3b, last]));
const TV = '[TV] Samsung 7 Series (55)';

const BOARDS: DiscoveryBoardItem[] = [
  {
    key: 'kilter',
    title: 'Kilter Original',
    subtitle: '12 x 12',
    boardName: 'kilter',
    layoutId: 1,
    sizeId: 10,
    setIds: '1,20',
  },
  {
    key: 'tension',
    title: 'Tension 2',
    subtitle: '12 x 12',
    boardName: 'tension',
    layoutId: 10,
    sizeId: 6,
    setIds: '12,13',
  },
  {
    key: 'moon',
    title: 'MoonBoard',
    subtitle: 'MoonBoard 2024 · 40°',
    boardName: 'moonboard',
    layoutId: 3,
    sizeId: 1,
    setIds: '5,6,7,8,9,10',
  },
];

const saved = (uuid: string, changes: Partial<GymBeacon>): GymBeacon => ({
  uuid,
  kind: 'EDDYSTONE',
  identity: uid(0xa1),
  deviceName: null,
  place: 'BOARD',
  board: { uuid: 'kilter', name: 'Kilter Original' },
  needsSecondSign: false,
  createdAt: '2027-01-02T09:00:00.000Z',
  ...changes,
});
const KILTER = saved('story-kilter', {});
const DESK = saved('story-desk', { identity: uid(0xb2), place: 'RECEPTION', board: null });
const SCREEN = saved('story-tv', {
  kind: 'NAME',
  identity: TV,
  deviceName: TV,
  board: { uuid: 'moon', name: 'MoonBoard' },
  needsSecondSign: true,
});
const LOST = saved('story-lost', { identity: uid(0xc3), board: null });

const heard = (kind: 'eddystone' | 'name', identity: string, rssi: number): HeardDevice => ({
  kind,
  identity,
  key: beaconKey(kind, identity),
  deviceName: kind === 'name' ? identity : null,
  rssi,
  wasClose: rssi > -60,
  isCommon: kind === 'name',
});
const AROUND = [
  heard('eddystone', uid(0xd4), -44),
  heard('name', TV, -68),
  heard('name', 'ShellyPlug-a8032abe54dc', -77),
  heard('name', 'LE-Bose Micro SoundLink', -88),
];

const list = (name: string, props: Partial<GymBeaconsViewProps> = {}): ComponentStory => ({
  name,
  layout: 'fullscreen',
  render: () => (
    <GymBeaconsView
      beacons={[KILTER, SCREEN, DESK]}
      status="idle"
      heardKeys={new Set()}
      trouble={null}
      isSaving={false}
      onCheck={noop}
      onMove={noop}
      onRemove={noop}
      {...props}
    />
  ),
});

function InSheet({ header, children }: { header: ReactElement; children: ReactNode }) {
  return (
    <ModalSheet
      surfaceSize="list"
      visible
      onClose={noop}
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
      scrollable={false}
      bodyClearsBottomInset
      header={header}
    >
      {children}
    </ModalSheet>
  );
}

function Listening(props: Partial<BeaconListenStepProps>) {
  const { t } = useTranslation('boards');
  const registered = useMemo(() => new Set([beaconKey('name', TV)]), []);
  return (
    <InSheet
      header={<SheetTopBar title={t('mobile.gymBeacons.listen.title')} leading={{ kind: 'cancel', onPress: noop }} />}
    >
      <BeaconListenStep
        status="listening"
        devices={AROUND}
        registered={registered}
        hidesBeacons={false}
        onPick={noop}
        onNewBeacon={noop}
        onListen={noop}
        {...props}
      />
    </InSheet>
  );
}

function Placing({ title, isCommon }: { title: string; isCommon: boolean }) {
  const { t } = useTranslation('boards');
  const [place, setPlace] = useState<BeaconPlace | null>(isCommon ? RECEPTION : 'kilter');
  return (
    <InSheet
      header={
        <SheetTopBar
          title={title}
          leading={{ kind: 'back', onPress: noop }}
          trailing={{ label: t('mobile.gymBeacons.place.add'), kind: 'confirm', prominent: true, onPress: noop }}
        />
      }
    >
      <BeaconPlaceStep boards={BOARDS} chosen={place} onChoose={setPlace} isCommon={isCommon} />
    </InSheet>
  );
}

function NewId() {
  const { t } = useTranslation('boards');
  return (
    <InSheet
      header={<SheetTopBar title={t('mobile.gymBeacons.newId.title')} leading={{ kind: 'back', onPress: noop }} />}
    >
      <BeaconNewIdStep uid={uid(0xd4)} />
    </InSheet>
  );
}

const inSheet = (name: string, sheet: ReactNode): ComponentStory => ({
  name,
  layout: 'fullscreen',
  render: () => sheet,
});

const stories: StoryModule = {
  title: 'Gyms / Beacons and devices',
  stories: {
    empty: list('None yet', { beacons: [] }),
    saved: list('The gym’s devices'),
    checked: list('After a check', {
      beacons: [KILTER, SCREEN, DESK, LOST],
      status: 'over',
      heardKeys: new Set([beaconKey('eddystone', KILTER.identity), beaconKey('name', TV)]),
    }),
    bluetoothOff: list('Bluetooth is off', { status: 'off' }),
    listening: inSheet('What the phone hears', <Listening />),
    nothingHeard: inSheet('Nothing heard, on Android', <Listening status="over" devices={[]} hidesBeacons />),
    place: inSheet('Where a beacon stands', <Placing title="Beacon 3bd4" isCommon={false} />),
    placeCommon: inSheet('Where a TV stands', <Placing title={TV} isCommon />),
    newId: inSheet('An ID for a new beacon', <NewId />),
  },
};
export default stories;
