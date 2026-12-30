import { useCallback, useEffect, useMemo, useState } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { StoryModule } from '../../dev/stories/types';
import type { BleBoardConfig } from '../../lib/ble/board-config-match';
import type { ResolvedBoardEntry } from '../../lib/ble/resolve-serials';
import type { DiscoveredDevice } from '../../lib/ble/types';
import { DevicePickerSheet } from './DevicePickerSheet';

const KILTER_UUID = '71250000-0000-4000-8000-000000000001';
const TENSION_UUID = '71250000-0000-4000-8000-000000000002';
const KILTER_CONFIG: BleBoardConfig = {
  boardName: 'kilter',
  layoutId: 8,
  sizeId: 25,
  setIds: '26,27,28,29',
  boardUuid: KILTER_UUID,
};
const TARGET_BOARD = { boardUuid: KILTER_UUID, boardName: 'kilter' };
const DEVICES: DiscoveredDevice[] = [
  { deviceId: 'qa-tension', name: 'Tension Board#99000002@3', rssi: -40 },
  { deviceId: 'qa-kilter', name: 'Kilter Board#99000001@3', rssi: -70 },
];
// A Kilter-built box advertises no serial, so nothing can say which board it is.
const BARE_KILTER: DiscoveredDevice = { deviceId: 'qa-bare-kilter', name: 'Kilter Board', rssi: -55 };

function fixtureBoard(boardUuid: string, boardType: string, name: string, serialNumber: string): UserBoard {
  return {
    uuid: boardUuid,
    slug: boardType === 'kilter' ? 'qa-kilter' : 'qa-tension',
    ownerId: 'qa-owner',
    boardType,
    layoutId: boardType === 'kilter' ? 8 : 10,
    sizeId: boardType === 'kilter' ? 25 : 6,
    setIds: boardType === 'kilter' ? '26,27,28,29' : '12,13',
    name,
    gymName: 'Boardsesh QA gym',
    isPublic: true,
    isUnlisted: false,
    hideLocation: false,
    isOwned: false,
    angle: 40,
    isAngleAdjustable: true,
    createdAt: '2026-10-30T00:00:00.000Z',
    totalAscents: 0,
    uniqueClimbers: 0,
    followerCount: 0,
    commentCount: 0,
    isFollowedByMe: false,
    canEdit: false,
    serialNumber,
  };
}

const RESOLVED_BOARDS = new Map<string, ResolvedBoardEntry>([
  ['99000001', { kind: 'saved', board: fixtureBoard(KILTER_UUID, 'kilter', 'QA Kilter Homewall Full', '99000001') }],
  ['99000002', { kind: 'saved', board: fixtureBoard(TENSION_UUID, 'tension', 'QA Tension 2 Mirror', '99000002') }],
]);

function GymBoardPicker({
  searching = false,
  targetMissing = false,
  withBareKilter = false,
  onReady,
}: {
  searching?: boolean;
  targetMissing?: boolean;
  withBareKilter?: boolean;
  onReady: () => void;
}) {
  const [open, setOpen] = useState(true);
  const handleDismiss = useCallback(() => setOpen(false), []);

  return (
    <DevicePickerSheet
      devices={[...(targetMissing ? DEVICES.slice(0, 1) : DEVICES), ...(withBareKilter ? [BARE_KILTER] : [])]}
      resolvedBoards={RESOLVED_BOARDS}
      currentBoardConfig={KILTER_CONFIG}
      targetBoard={TARGET_BOARD}
      isScanning={searching}
      mode={searching ? 'searching' : 'list'}
      open={open}
      onPresented={onReady}
      onDismiss={handleDismiss}
      onSelect={handleDismiss}
    />
  );
}

// A busy gym: five controllers whose signals cross as the climber stands still.
// Each column is one board's reading, stepped every CROSSING_STEP_MS.
const CROSSING_STEP_MS = 1_500;
const CROSSING_BOARDS = [
  { deviceId: 'qa-crossing-1', name: 'Tension Board#99000011@3', readings: [-45, -68, -84] },
  { deviceId: 'qa-crossing-2', name: 'Tension Board#99000012@3', readings: [-66, -48, -70] },
  { deviceId: 'qa-crossing-3', name: 'Kilter Board#99000013@3', readings: [-72, -86, -50] },
  { deviceId: 'qa-crossing-4', name: 'Kilter Board#99000014@3', readings: [-86, -72, -46] },
  { deviceId: 'qa-crossing-5', name: 'Tension Board#99000015@3', readings: [-90, -52, -78] },
];
const NO_RESOLVED_BOARDS: ReadonlyMap<string, ResolvedBoardEntry> = new Map();

/** Signals that keep crossing while the list is open (#9475): the rows hold their places, only the bars move. */
function CrossingSignalsPicker({ onReady }: { onReady: () => void }) {
  const [open, setOpen] = useState(true);
  const [step, setStep] = useState(0);
  const handleDismiss = useCallback(() => setOpen(false), []);
  useEffect(() => {
    const interval = setInterval(() => setStep((current) => current + 1), CROSSING_STEP_MS);
    return () => clearInterval(interval);
  }, []);
  const devices = useMemo<DiscoveredDevice[]>(
    () =>
      CROSSING_BOARDS.map(({ deviceId, name, readings }) => ({
        deviceId,
        name,
        rssi: readings[step % readings.length] ?? -100,
      })),
    [step],
  );

  return (
    <DevicePickerSheet
      devices={devices}
      resolvedBoards={NO_RESOLVED_BOARDS}
      isScanning
      open={open}
      onPresented={onReady}
      onDismiss={handleDismiss}
      onSelect={handleDismiss}
    />
  );
}

function noop() {}

function EmptyScanPicker({ scanning = false, onReady }: { scanning?: boolean; onReady: () => void }) {
  const [open, setOpen] = useState(true);
  const handleDismiss = useCallback(() => setOpen(false), []);

  return (
    <DevicePickerSheet
      devices={[]}
      resolvedBoards={RESOLVED_BOARDS}
      currentBoardConfig={KILTER_CONFIG}
      targetBoard={TARGET_BOARD}
      isScanning={scanning}
      open={open}
      onPresented={onReady}
      onDismiss={handleDismiss}
      onSelect={handleDismiss}
      onScanAgain={noop}
      onBrowseForNow={noop}
      onNoLeds={noop}
    />
  );
}

const stories: StoryModule = {
  title: 'Bluetooth / Gym board picker',
  stories: {
    firstConnection: {
      name: 'First Kilter connection beside a stronger Tension',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => <GymBoardPicker onReady={onReady} />,
    },
    allBoards: {
      name: 'Nearby boards during reconnect',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => <GymBoardPicker onReady={onReady} searching />,
    },
    targetMissing: {
      name: 'The intended Kilter is not advertising',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => <GymBoardPicker onReady={onReady} targetMissing />,
    },
    bareKilter: {
      name: 'A serial-less Kilter box lists under the intended Kilter',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => <GymBoardPicker onReady={onReady} withBareKilter />,
    },
    bareKilterOnly: {
      name: 'Only a serial-less Kilter box beside the Tension',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => <GymBoardPicker onReady={onReady} targetMissing withBareKilter />,
    },
    crossingSignals: {
      name: 'Rows hold their places while signals cross',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => <CrossingSignalsPicker onReady={onReady} />,
    },
    scanning: {
      name: 'Scanning with nothing heard yet',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => <EmptyScanPicker onReady={onReady} scanning />,
    },
    noneFound: {
      name: 'Scan ended with no boards nearby',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => <EmptyScanPicker onReady={onReady} />,
    },
  },
};

export default stories;
