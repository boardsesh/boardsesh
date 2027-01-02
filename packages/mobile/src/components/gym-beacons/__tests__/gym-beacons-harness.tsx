// The setup screen under test, with a radio and a server that the tests speak for. Import it before the screen.
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import type { HeardDevice } from '../../../lib/gym-beacons/heard-devices';
import type { ListeningStatus } from '../../../lib/gym-beacons/use-device-listening';

type Action = { label?: string; kind?: string; disabled?: boolean; loading?: boolean; onPress: () => void };
export const app = {
  isOn: true,
  isOffline: false,
  isSignedIn: true,
  isSure: true,
  hidesBeacons: false,
  asked: [] as string[],
  reported: [] as unknown[],
  copied: [] as string[],
  bar: {} as { trailing?: Action },
};
/** What is around the phone, and how each listening ends. */
export const radio = {
  around: [] as HeardDevice[],
  answer: 'listening' as ListeningStatus,
  listened: 0,
  stopped: 0,
  end: [] as ((status: ListeningStatus) => void)[],
};
export const server = {
  CanManageGymBeacons: vi.fn(),
  GymBeacons: vi.fn(),
  AddGymBeacon: vi.fn(),
  MoveGymBeacon: vi.fn(),
  RemoveGymBeacon: vi.fn(),
};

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
        setStatus((before) => (before === 'listening' ? 'stopped' : before));
      }, []);
      return { status, heard: ['listening', 'over', 'stopped'].includes(status) ? radio.around : [], listen, stop };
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
import { settled } from '../../moderation/__tests__/queue-on-screen';
import { GymBeaconsScreen } from '../GymBeaconsScreen';

export const UID = `${BOARDSESH_BEACON_NAMESPACE}a1b2c3d4e5f6`;
export const TV = 'Bar TV';
export const SAVED_BEACON = {
  uuid: 'saved-beacon',
  kind: 'EDDYSTONE',
  identity: UID,
  deviceName: null,
  place: 'BOARD',
  board: { uuid: 'kilter', name: 'The Kilter' },
  needsSecondSign: false,
};
export const SAVED_TV = {
  uuid: 'saved-tv',
  kind: 'NAME',
  identity: TV,
  deviceName: TV,
  place: 'RECEPTION',
  board: null,
  needsSecondSign: true,
};
export const device = (kind: 'eddystone' | 'name', identity: string, over: Partial<HeardDevice> = {}): HeardDevice => ({
  kind,
  identity,
  key: beaconKey(kind, identity),
  deviceName: kind === 'name' ? identity : null,
  rssi: -50,
  wasClose: true,
  isCommon: kind === 'name',
  ...over,
});
export const COMMON = 'Other devices can have the same name';

export async function open(...saved: unknown[]) {
  server.GymBeacons.mockResolvedValue({ gymBeacons: saved });
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <GymBeaconsScreen gymUuid="cellar" />
    </QueryClientProvider>,
  );
  await settled();
}
export async function pressAdd() {
  act(() => app.bar.trailing?.onPress());
  await settled();
}
export const end = (status: ListeningStatus) => act(() => radio.end.at(-1)?.(status));
export const row = (title: string) => screen.getByRole('group', { name: title });
export const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
export const alert = () => screen.queryByRole('alert')?.textContent;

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

export async function chooseMove() {
  screen.getByRole('menuitem', { name: 'Move' }).click();
  await settled();
}
