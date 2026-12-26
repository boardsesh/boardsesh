// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryAccess, LinkedVideo } from '../../../../modules/video-intake/src/library-contract';
import { linked } from '../../../lib/attempts/__tests__/linked-phone';
import type { ImportWay } from '../import-way';

type Container = { children?: ReactNode };
type Action = { label?: string; onPress: () => void; disabled?: boolean };
const phone = vi.hoisted(() => ({
  // The colours are read while the files load, and those of iOS need more of React Native.
  os: 'android',
  isOn: true,
  access: 'all' as string,
  hasSeen: null as boolean | null,
  library: { access: vi.fn(), ask: vi.fn(), extend: vi.fn() },
  settings: vi.fn(),
  returns: (_state: string) => {},
  said: vi.fn(),
}));
vi.mock('react-native', () => ({
  AccessibilityInfo: { announceForAccessibility: phone.said },
  View: ({ children }: Container) => <div>{children}</div>,
  ScrollView: ({ children }: Container) => <div>{children}</div>,
  StyleSheet: { create: (styles: unknown) => styles },
  Platform: {
    get OS() {
      return phone.os;
    },
    select: (options: { default?: unknown }) => options.default,
  },
  AppState: {
    addEventListener: (_event: string, listener: typeof phone.returns) => {
      phone.returns = listener;
      return { remove: () => {} };
    },
  },
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('react-i18next', () => {
  const words = { t: (key: string) => key };
  return { useTranslation: () => words };
});
vi.mock('../../../../modules/video-intake/src', () => ({ videoIntake: {} }));
vi.mock('../../../../modules/video-intake/src/library', () => ({ videoLibrary: phone.library }));
vi.mock('../../../lib/preference-store', () => ({
  getPreference: async () => phone.hasSeen,
  setPreference: async (_key: string, seen: boolean) => void (phone.hasSeen = seen),
}));
vi.mock('../../../lib/open-app-settings', () => ({ openAppSettings: phone.settings }));
vi.mock('../../../providers/feature-flags-provider', () => ({ useFeatureFlag: () => phone.isOn }));
vi.mock('../../../providers/theme-provider', () => ({ AlwaysDark: ({ children }: Container) => <>{children}</> }));
vi.mock('../../ReadableColumn', () => ({ ReadableColumn: ({ children }: Container) => <div>{children}</div> }));
vi.mock('../../InsetGroupedList', () => ({ InsetGroupedList: ({ children }: Container) => <div>{children}</div> }));
vi.mock('../../Text', () => ({ Text: ({ children }: Container) => <p>{children}</p> }));
vi.mock('../../InsetGroupedActionRow', () => ({
  InsetGroupedActionRow: ({ label, onPress, disabled, loading }: Action & { loading?: boolean }) => (
    <button onClick={onPress} disabled={disabled || loading}>
      {label}
    </button>
  ),
}));
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({ leading, trailing }: { leading: Action; trailing?: Action }) => (
    <>
      <button onClick={leading.onPress} disabled={leading.disabled}>
        close
      </button>
      {trailing ? (
        <button onClick={trailing.onPress} disabled={trailing.disabled}>
          {trailing.label}
        </button>
      ) : null}
    </>
  ),
}));

import { ImportGate } from '../ImportGate';
import { useImportGate } from '../use-import-gate';

const chosen: LinkedVideo[] = [linked('new')];
let gate: ReturnType<typeof useImportGate>;
function Screen() {
  gate = useImportGate();
  return gate.step ? <ImportGate gate={gate} step={gate.step} /> : <p>the list</p>;
}
/** What Import videos led to. Still undefined while a screen waits for the climber. */
async function tapImport() {
  const { unmount } = render(<Screen />);
  const came = { way: undefined as ImportWay | null | undefined, unmount };
  await act(async () => {
    void gate.pass().then((way) => (came.way = way));
  });
  return came;
}
const press = (label: string) => act(async () => void fireEvent.click(screen.getByText(label)));
const allow = (access: LibraryAccess) => (phone.access = access);

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(phone, { os: 'ios', isOn: true, hasSeen: true });
  allow('all');
  phone.library.access.mockImplementation(async () => phone.access);
});
afterEach(cleanup);

describe('the tap on Import videos', () => {
  it.each<[LibraryAccess, ImportWay]>([
    ['all', { kind: 'link' }],
    ['denied', { kind: 'copy', reason: 'access' }],
    ['blocked', { kind: 'copy', reason: 'access' }],
  ])('goes straight on once they know, with access %s', async (access, way) => {
    allow(access);
    expect((await tapImport()).way).toEqual(way);
    expect(screen.getByText('the list')).toBeTruthy();
  });

  it('copies as before while links are off, and asks the phone nothing', async () => {
    phone.isOn = false;
    phone.hasSeen = null;
    expect((await tapImport()).way).toEqual({ kind: 'copy' });
    expect(phone.library.access).not.toHaveBeenCalled();
  });

  it('has nothing to ask on Android', async () => {
    phone.os = 'android';
    phone.hasSeen = null;
    expect((await tapImport()).way).toEqual({ kind: 'link' });
    expect(phone.library.access).not.toHaveBeenCalled();
  });
});

describe('the first import', () => {
  beforeEach(() => {
    phone.hasSeen = null;
  });

  it.each<[LibraryAccess, ImportWay, string | null]>([
    ['all', { kind: 'link' }, null],
    ['denied', { kind: 'copy', reason: 'access' }, 'linking.introOff'],
    ['blocked', { kind: 'copy', reason: 'access' }, 'linking.introOff'],
  ])('says once what happens, without asking the phone again when access is %s', async (access, way, line) => {
    allow(access);
    const came = await tapImport();
    expect(came.way).toBeUndefined();
    expect(screen.queryByText('linking.introAsks')).toBeNull();
    expect(screen.queryByText('linking.introOff') !== null).toBe(line !== null);
    // Nothing stays in Photos then, so it doesn't say so.
    expect(screen.queryByText('linking.introLinks') !== null).toBe(line === null);
    expect(phone.said).toHaveBeenCalledWith(line ? 'linking.introOffTitle' : 'linking.introTitle');
    await press('linked.continue');
    expect(came.way).toEqual(way);
    expect(phone.library.ask).not.toHaveBeenCalled();
    expect(phone.hasSeen).toBe(true);
  });

  it.each<[LibraryAccess, ImportWay]>([
    ['all', { kind: 'link' }],
    ['denied', { kind: 'copy', reason: 'access' }],
  ])('asks the phone after our own words, and follows the answer %s', async (access, way) => {
    allow('unasked');
    phone.library.ask.mockResolvedValue({ access, chosen: [], skipped: 0 });
    const came = await tapImport();
    expect(screen.getByText('linking.introAsks')).toBeTruthy();
    expect(phone.library.ask).not.toHaveBeenCalled();
    await press('linked.continue');
    expect(phone.library.ask).toHaveBeenCalledWith({ readChosen: true });
    expect(came.way).toEqual(way);
  });

  it('brings in the videos they chose in the question of the phone', async () => {
    allow('unasked');
    phone.library.ask.mockResolvedValue({ access: 'limited', chosen, skipped: 0 });
    const came = await tapImport();
    await press('linked.continue');
    expect(came.way).toEqual({ kind: 'chosen', videos: chosen });
  });

  it('goes on to the choice when they gave some access and chose no video', async () => {
    allow('unasked');
    phone.library.ask.mockResolvedValue({ access: 'limited', chosen: [], skipped: 0 });
    const came = await tapImport();
    await press('linked.continue');
    expect(came.way).toBeUndefined();
    expect(screen.getByText('linking.limitedTitle')).toBeTruthy();
  });

  it('shows the words again after they went back', async () => {
    allow('unasked');
    const came = await tapImport();
    await press('close');
    expect(came.way).toBeNull();
    expect(phone.hasSeen).toBeNull();
    expect(phone.library.ask).not.toHaveBeenCalled();
    expect(screen.getByText('the list')).toBeTruthy();
  });

  it('says so when the question of the phone did not open, and can try again', async () => {
    allow('unasked');
    phone.library.ask.mockRejectedValueOnce(new Error('No screen'));
    phone.library.ask.mockResolvedValueOnce({ access: 'all', chosen: [], skipped: 0 });
    const came = await tapImport();
    await press('linked.continue');
    expect(screen.getByText('bulk.arriving.noPicker')).toBeTruthy();
    expect(came.way).toBeUndefined();
    await press('linked.continue');
    expect(came.way).toEqual({ kind: 'link' });
  });
});

describe('with access to some of their videos', () => {
  beforeEach(() => {
    allow('limited');
  });

  it('takes the new ones they add, without a second pick', async () => {
    phone.library.extend.mockResolvedValue({ chosen, skipped: 0 });
    const came = await tapImport();
    await press('linking.chooseNew');
    expect(came.way).toEqual({ kind: 'chosen', videos: chosen });
  });

  it('stays and says so when they added none', async () => {
    phone.library.extend.mockResolvedValue({ chosen: [], skipped: 0 });
    const came = await tapImport();
    await press('linking.chooseNew');
    expect(screen.getByText('linking.noneNew')).toBeTruthy();
    expect(phone.said).toHaveBeenLastCalledWith('linking.noneNew');
    expect(came.way).toBeUndefined();
    await press('linking.pick');
    expect(came.way).toEqual({ kind: 'link' });
  });

  it('opens Settings, and goes on by itself when they gave access to everything there', async () => {
    const came = await tapImport();
    await press('linking.giveAll');
    expect(phone.settings).toHaveBeenCalledOnce();
    allow('all');
    await act(async () => phone.returns('active'));
    expect(came.way).toEqual({ kind: 'link' });
  });

  it('chooses nothing when the screen goes away', async () => {
    const came = await tapImport();
    came.unmount();
    await act(async () => {});
    expect(came.way).toBeNull();
  });
});
