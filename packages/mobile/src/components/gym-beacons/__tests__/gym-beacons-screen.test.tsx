// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HeardDevice } from '../../../lib/gym-beacons/heard-devices';
import type { ListeningStatus } from '../../../lib/gym-beacons/use-device-listening';

type Action = { label?: string; kind?: string; disabled?: boolean; loading?: boolean; onPress: () => void };
const app = vi.hoisted(() => ({
  isOn: true,
  isOffline: false,
  isSignedIn: true,
  isSure: true,
  hidesBeacons: false,
  asked: [] as string[],
  reported: [] as unknown[],
  copied: [] as string[],
  bar: {} as { trailing?: Action },
}));
/** What is around the phone, and how each listening ends. */
const radio = vi.hoisted(() => ({
  around: [] as HeardDevice[],
  answer: 'listening' as ListeningStatus,
  listened: 0,
  stopped: 0,
  end: [] as ((status: ListeningStatus) => void)[],
}));
const server = vi.hoisted(() => ({
  CanManageGymBeacons: vi.fn(),
  GymBeacons: vi.fn(),
  AddGymBeacon: vi.fn(),
  MoveGymBeacon: vi.fn(),
  RemoveGymBeacon: vi.fn(),
}));

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('expo-router', () => ({
  Stack: { Screen: ({ options }: { options: { title: string } }) => <h1>{options.title}</h1> },
}));
vi.mock('expo-crypto', () => ({ getRandomBytes: (length: number) => new Uint8Array(length).fill(0x5a) }));
vi.mock('expo-clipboard', () => ({
  setStringAsync: async (words: string) => {
    app.copied.push(words);
    return true;
  },
}));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children: ReactNode }) => <div data-testid="masked">{children}</div>,
}));
vi.mock('@expo/ui/community/bottom-sheet', async () => ({
  BottomSheetFlatList: (await import('../../video-player/__tests__/fake-sheets')).sheets.FlashList.FlashList,
}));
vi.mock('../../../hooks/use-header-actions', () => ({
  useHeaderActions: (bar: typeof app.bar) => {
    app.bar = bar;
  },
}));
vi.mock('../../../hooks/use-stack-screen-options', () => ({ useStackScreenOptions: () => ({}) }));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => app.isOffline }));
vi.mock('../../../hooks/use-viewer-user-id', () => ({ useViewerUserId: () => (app.isSignedIn ? 'me' : null) }));
vi.mock('../../../hooks/use-window-bottom-inset', () => ({ useWindowBottomInset: () => 0 }));
vi.mock('../../../hooks/use-offline-query-state', () => ({
  useOfflineQueryState: ({ status }: { status: string }) => ({ isBlocked: status === 'error', reason: 'error' }),
}));
vi.mock('../../../lib/ble/bluetooth-unavailable-alert', () => ({ bluetoothBlockedBody: () => 'Bluetooth is blocked' }));
vi.mock('../../../lib/open-app-settings', () => ({ canOpenAppSettings: () => true, openAppSettings: vi.fn() }));
vi.mock('../../../lib/error-reporting', () => ({
  reportHandledError: (_error: Error, context: unknown) => app.reported.push(context),
}));
vi.mock('../../../lib/haptics', () => ({ hapticLight: () => {} }));
vi.mock('../../../lib/graphql/client', () => ({
  getHttpClient: () => ({
    request: async (document: string, variables: unknown) => {
      const operation = /(?:query|mutation) (\w+)/.exec(document)?.[1] as keyof typeof server;
      return server[operation](variables);
    },
  }),
}));
vi.mock('../../../lib/graphql/hooks/use-gym-boards', () => ({
  useGymBoards: () => ({
    data: [
      { uuid: 'kilter', name: 'The Kilter', isPublic: true, isUnlisted: false },
      { uuid: 'office', name: 'Office wall', isPublic: false, isUnlisted: false },
    ],
  }),
}));
vi.mock('../../gym-page/gym-board-items', () => ({
  gymBoardsToItems: (boards: { uuid: string; name: string }[]) =>
    boards.map(({ uuid, name }) => ({ key: uuid, title: name })),
}));
vi.mock('../../../lib/gym-beacons/android-hides-beacons', () => ({ androidHidesBeacons: () => app.hidesBeacons }));
vi.mock('../../../lib/gym-beacons/use-device-listening', async () => {
  const { useCallback, useState } = await import('react');
  return {
    useDeviceListening: () => {
      const [status, setStatus] = useState<ListeningStatus>('idle');
      const listen = useCallback(() => {
        radio.listened += 1;
        radio.end.push(setStatus);
        setStatus(radio.answer);
      }, []);
      const stop = useCallback(() => {
        radio.stopped += 1;
        setStatus((before) => (before === 'listening' ? 'over' : before));
      }, []);
      return { status, heard: status === 'listening' || status === 'over' ? radio.around : [], listen, stop };
    },
  };
});
vi.mock('../../../lib/spray/use-spray-label-options', () => ({ useSprayLabelOptions: () => ({}) }));
vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: app.isSignedIn, isLoading: false }),
}));
vi.mock('../../../providers/dialog-provider', () => ({
  useConfirm:
    () =>
    async ({ title }: { title: string }) => {
      app.asked.push(title);
      return app.isSure;
    },
}));
vi.mock('../../../providers/feature-flag-context', () => ({ useFeatureFlag: () => app.isOn }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => <i role="progressbar" /> }));
vi.mock('../../AppMenu', async () => (await import('../../video-post/__tests__/fake-native')).controls.AppMenu);
vi.mock('../../ArtRow', () => ({
  ArtRow: (row: {
    title: string;
    subtitle?: ReactNode;
    status?: ReactNode;
    accessory?: ReactNode;
    selected?: boolean;
    testID: string;
    onPress?: () => void;
  }) => (
    <div data-testid={row.testID} aria-label={row.title} role="group">
      {row.onPress ? (
        <button aria-pressed={row.selected} onClick={row.onPress}>
          {row.title}
        </button>
      ) : (
        row.title
      )}
      {row.subtitle}
      {row.status}
      {typeof row.accessory === 'string' ? null : row.accessory}
    </div>
  ),
}));
vi.mock('../../board-discovery/DiscoveryBoardArt', () => ({ DiscoveryBoardArt: () => null }));
vi.mock('../../Button', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.Button);
vi.mock('../../Card', () => ({ Card: ({ children }: { children: ReactNode }) => <article>{children}</article> }));
vi.mock('../../comp-setup/CompFormParts', () => ({
  CompFormScroll: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  CompFootnote: ({ children }: { children: ReactNode }) => <small>{children}</small>,
}));
vi.mock('../../EmptyState', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.EmptyState);
vi.mock('../../gym-page/InsetGroupedCell', () => ({
  InsetGroupedCell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock(
  '../../InlineSheetError',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InlineSheetError,
);
vi.mock(
  '../../InsetGroupedList',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedList,
);
vi.mock('../../ModalSheet', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.ModalSheet);
vi.mock('../../OfflineState', () => ({
  OfflineState: ({ reason, onRetry }: { reason: string; onRetry: () => void }) => (
    <button onClick={onRetry}>{`placard: ${reason}`}</button>
  ),
}));
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({ title, leading, trailing }: { title: string; leading: Action; trailing?: Action }) => (
    <header>
      <h2>{title}</h2>
      <button disabled={leading.disabled} onClick={leading.onPress}>
        {leading.kind}
      </button>
      {trailing ? (
        <button disabled={trailing.disabled || trailing.loading} onClick={trailing.onPress}>
          {trailing.label}
        </button>
      ) : null}
    </header>
  ),
}));
vi.mock('../../StatusPill', () => ({ StatusPill: ({ label }: { label: string }) => <em>{label}</em> }));
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import { BOARDSESH_BEACON_NAMESPACE } from '@boardsesh/gym-beacons';
import { beaconKey } from '../../../lib/gym-beacons/heard-devices';
import { onItsWay, refused, settled, sheet, tap, text } from '../../moderation/__tests__/queue-on-screen';
import { GymBeaconsScreen } from '../GymBeaconsScreen';

const UID = `${BOARDSESH_BEACON_NAMESPACE}a1b2c3d4e5f6`;
const TV = 'Bar TV';
const SAVED_BEACON = {
  uuid: 'saved-beacon',
  kind: 'EDDYSTONE',
  identity: UID,
  deviceName: null,
  place: 'BOARD',
  board: { uuid: 'kilter', name: 'The Kilter' },
  needsSecondSign: false,
};
const SAVED_TV = {
  uuid: 'saved-tv',
  kind: 'NAME',
  identity: TV,
  deviceName: TV,
  place: 'RECEPTION',
  board: null,
  needsSecondSign: true,
};
const device = (kind: 'eddystone' | 'name', identity: string, over: Partial<HeardDevice> = {}): HeardDevice => ({
  kind,
  identity,
  key: beaconKey(kind, identity),
  deviceName: kind === 'name' ? identity : null,
  rssi: -50,
  wasClose: true,
  isCommon: kind === 'name',
  ...over,
});
const COMMON = 'Other devices can have the same name';

async function open(...saved: unknown[]) {
  server.GymBeacons.mockResolvedValue({ gymBeacons: saved });
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <GymBeaconsScreen gymUuid="cellar" />
    </QueryClientProvider>,
  );
  await settled();
}
async function pressAdd() {
  act(() => app.bar.trailing?.onPress());
  await settled();
}
const end = (status: ListeningStatus) => act(() => radio.end.at(-1)?.(status));
const row = (title: string) => screen.getByRole('group', { name: title });
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const alert = () => screen.queryByRole('alert')?.textContent;

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(app, {
    isOn: true,
    isOffline: false,
    isSignedIn: true,
    isSure: true,
    hidesBeacons: false,
    asked: [],
    reported: [],
    copied: [],
    bar: {},
  });
  Object.assign(radio, { around: [], answer: 'listening', listened: 0, stopped: 0, end: [] });
  server.CanManageGymBeacons.mockResolvedValue({ gym: { viewerCanManageGymBeacons: true } });
  server.AddGymBeacon.mockResolvedValue({ addGymBeacon: SAVED_BEACON });
  server.MoveGymBeacon.mockResolvedValue({ moveGymBeacon: SAVED_BEACON });
  server.RemoveGymBeacon.mockResolvedValue({ removeGymBeacon: true });
});
afterEach(cleanup);

describe('who gets in', () => {
  it.each([
    ['the flag is off', { isOn: false }],
    ['nobody is signed in', { isSignedIn: false }],
  ])('is nobody while %s, and the server isn’t asked', async (_when, state) => {
    Object.assign(app, state);
    await open();
    expect(text()).toContain('You can’t add devices here');
    expect(app.bar.trailing).toBeUndefined();
    expect(server.GymBeacons).not.toHaveBeenCalled();
  });

  it('is not a climber the server says no to', async () => {
    server.CanManageGymBeacons.mockResolvedValue({ gym: { viewerCanManageGymBeacons: false } });
    await open();
    expect(text()).toContain('You can’t add devices here');
    expect(app.bar.trailing).toBeUndefined();
  });

  it('can try again when the list didn’t load', async () => {
    server.CanManageGymBeacons.mockRejectedValue(new Error('no'));
    await open();
    await settled();
    server.CanManageGymBeacons.mockResolvedValue({ gym: { viewerCanManageGymBeacons: true } });
    await tap('placard: error');
    expect(text()).toContain('No beacons or devices yet');
  });
});

describe('the gym’s devices', () => {
  it('say where they stand, and which ones need a second sign', async () => {
    await open(SAVED_BEACON, SAVED_TV);
    expect(row('Beacon e5f6').textContent).toContain('Next to The Kilter');
    expect(row('Beacon e5f6').textContent).not.toContain(COMMON);
    expect(row(TV).textContent).toContain('At reception');
    expect(row(TV).textContent).toContain(COMMON);
  });

  it('say so when their board is gone', async () => {
    await open({ ...SAVED_BEACON, board: null });
    expect(row('Beacon e5f6').textContent).toContain('Its board isn’t listed at your gym now');
  });

  it('are out of a screen recording', async () => {
    await open(SAVED_TV);
    expect(screen.getByTestId('masked').contains(row(TV))).toBe(true);
  });

  it('don’t start the radio by themselves', async () => {
    await open(SAVED_BEACON);
    expect(radio.listened).toBe(0);
  });

  it('are checked all at once, and one is only missing when the time is up', async () => {
    radio.around = [device('name', TV)];
    await open(SAVED_BEACON, SAVED_TV);
    await tap('Check which ones this phone hears');
    expect(row(TV).textContent).toContain('Heard now');
    expect(row('Beacon e5f6').textContent).not.toContain('Not heard');
    end('over');
    expect(row('Beacon e5f6').textContent).toContain('Not heard');
  });

  it('aren’t called missing when the phone couldn’t listen', async () => {
    radio.answer = 'off';
    await open(SAVED_BEACON);
    await tap('Check which ones this phone hears');
    expect(row('Beacon e5f6').textContent).not.toContain('Not heard');
    expect(button('Listen again')).toBeDefined();
  });

  it('go after a yes', async () => {
    await open(SAVED_TV);
    app.isSure = false;
    const menu = within(screen.getByRole('menu', { name: `Options for ${TV}` }));
    menu.getByRole('menuitem', { name: 'Remove' }).click();
    await settled();
    expect(app.asked).toEqual([`Remove ${TV}?`]);
    expect(server.RemoveGymBeacon).not.toHaveBeenCalled();
    app.isSure = true;
    server.GymBeacons.mockResolvedValue({ gymBeacons: [] });
    menu.getByRole('menuitem', { name: 'Remove' }).click();
    await settled();
    expect(server.RemoveGymBeacon).toHaveBeenCalledWith({ uuid: 'saved-tv' });
    expect(text()).toContain('No beacons or devices yet');
  });
});

describe('adding one', () => {
  it('is picking it, saying where it stands and Add', async () => {
    radio.around = [device('eddystone', UID)];
    await open();
    await pressAdd();
    expect(radio.listened).toBe(1);
    await tap('Beacon e5f6', sheet());
    expect(radio.stopped).toBeGreaterThan(0);
    expect(button('Add').disabled).toBe(true);
    await tap('The Kilter', sheet());
    server.GymBeacons.mockResolvedValue({ gymBeacons: [SAVED_BEACON] });
    await tap('Add', sheet());
    expect(server.AddGymBeacon).toHaveBeenCalledWith({
      input: { gymUuid: 'cellar', boardUuid: 'kilter', kind: 'EDDYSTONE', identity: UID, deviceName: null },
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(row('Beacon e5f6').textContent).toContain('Next to The Kilter');
  });

  it('offers reception and the boards that climbers can see', async () => {
    radio.around = [device('name', TV)];
    await open();
    await pressAdd();
    await tap(TV, sheet());
    expect(sheet().getByRole('button', { name: 'Reception' })).toBeDefined();
    expect(sheet().queryByRole('button', { name: 'Office wall' })).toBeNull();
    expect(text()).toContain(COMMON);
    await tap('Reception', sheet());
    await tap('Add', sheet());
    expect(server.AddGymBeacon).toHaveBeenCalledWith({
      input: { gymUuid: 'cellar', boardUuid: null, kind: 'NAME', identity: TV, deviceName: TV },
    });
  });

  it('marks what the gym has already, which can’t be picked', async () => {
    radio.around = [device('name', TV)];
    await open(SAVED_TV);
    await pressAdd();
    expect(sheet().getByRole('group', { name: TV }).textContent).toContain('Added');
    expect(sheet().queryByRole('button', { name: TV })).toBeNull();
  });

  it('keeps the sheet and says why when it didn’t save', async () => {
    radio.around = [device('name', TV)];
    server.AddGymBeacon.mockRejectedValue(refused('GYM_BEACON_LIMIT'));
    await open();
    await pressAdd();
    await tap(TV, sheet());
    await tap('Reception', sheet());
    await tap('Add', sheet());
    expect(alert()).toBe('Your gym has 20 devices. Remove one first.');
    expect(app.reported).toEqual([]);
    server.AddGymBeacon.mockResolvedValue({ addGymBeacon: SAVED_TV });
    await tap('Add', sheet());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('can’t be pressed twice', async () => {
    const saving = onItsWay();
    radio.around = [device('name', TV)];
    server.AddGymBeacon.mockReturnValue(saving.answer);
    await open();
    await pressAdd();
    await tap(TV, sheet());
    await tap('Reception', sheet());
    await tap('Add', sheet());
    expect(button('Add').disabled).toBe(true);
    await saving.arrive({ addGymBeacon: SAVED_TV });
    expect(server.AddGymBeacon).toHaveBeenCalledTimes(1);
  });

  it('sends nothing without a connection', async () => {
    app.isOffline = true;
    radio.around = [device('name', TV)];
    await open();
    await pressAdd();
    await tap(TV, sheet());
    await tap('Reception', sheet());
    await tap('Add', sheet());
    expect(alert()).toContain('You’re offline');
    expect(server.AddGymBeacon).not.toHaveBeenCalled();
  });

  it('explains an empty list, and why Android hears no beacons', async () => {
    app.hidesBeacons = true;
    await open();
    await pressAdd();
    expect(text()).toContain('can’t hear beacons on Android');
    expect(text()).not.toContain('This phone didn’t hear anything');
    end('over');
    expect(text()).toContain('This phone didn’t hear anything');
    await tap('Listen again', sheet());
    expect(radio.listened).toBe(2);
  });

  it('leads to the Settings app when Bluetooth is blocked', async () => {
    radio.answer = 'blocked';
    await open();
    await pressAdd();
    expect(text()).toContain('Bluetooth is blocked');
    expect(sheet().getByRole('button', { name: 'Open Settings' })).toBeDefined();
  });
});

describe('a new beacon', () => {
  it('gets an ID to copy in two parts, the same one until the sheet closes', async () => {
    await open();
    await pressAdd();
    await tap('Set up a new beacon', sheet());
    await tap('Copy Namespace', sheet());
    await tap('Copy Instance', sheet());
    expect(app.copied).toEqual([BOARDSESH_BEACON_NAMESPACE, '5a5a5a5a5a5a']);
    await tap('back', sheet());
    expect(radio.listened).toBe(2);
    await tap('Set up a new beacon', sheet());
    expect(text()).toContain('5a5a5a5a5a5a');
  });
});

describe('moving one', () => {
  it('starts where it stands, and saves only a change', async () => {
    await open(SAVED_TV);
    await chooseMove();
    expect(radio.listened).toBe(0);
    expect(sheet().getByRole('button', { name: 'Reception' }).getAttribute('aria-pressed')).toBe('true');
    expect(button('Save').disabled).toBe(true);
    await tap('The Kilter', sheet());
    await tap('Save', sheet());
    expect(server.MoveGymBeacon).toHaveBeenCalledWith({ uuid: 'saved-tv', boardUuid: 'kilter' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

async function chooseMove() {
  screen.getByRole('menuitem', { name: 'Move' }).click();
  await settled();
}
