// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Archive } from '../../../../lib/attempts/use-archive';

const phone = vi.hoisted(() => ({
  os: 'ios',
  hasModule: true,
  access: 'all',
  sure: true,
  question: vi.fn(),
  library: { access: vi.fn(), ask: vi.fn() },
  settings: vi.fn(),
}));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return phone.os;
    },
  },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('react-i18next', () => {
  const words = { t: (key: string) => key };
  return { useTranslation: () => words };
});
vi.mock('../../../../../modules/video-intake/src/library', () => ({
  get videoLibrary() {
    return phone.hasModule ? phone.library : null;
  },
}));
vi.mock('../../../../lib/attempts/use-archive', () => ({ useArchiveRevision: () => 0 }));
vi.mock('../../../../lib/open-app-settings', () => ({ openAppSettings: phone.settings }));
vi.mock('../../../../providers/dialog-provider', () => ({
  useConfirm: () => async (asked: { confirmLabel: string }) => {
    phone.question(asked.confirmLabel);
    return phone.sure;
  },
}));
import { useAlbum } from '../use-album';

const album = { isOn: vi.fn(), turnOn: vi.fn(), turnOff: vi.fn() };
const archive = { album } as unknown as Archive;
async function shown() {
  const page = renderHook(() => useAlbum(archive));
  await act(async () => {});
  const toggle = () => {
    const [row] = page.result.current?.rows ?? [];
    if (row?.kind !== 'toggle') {
      throw new Error('No switch');
    }
    return row;
  };
  return { page, toggle, flip: (next: boolean) => act(async () => toggle().onValueChange(next)) };
}
beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(phone, { os: 'ios', hasModule: true, access: 'all', sure: true });
  phone.library.access.mockImplementation(async () => phone.access);
  album.isOn.mockResolvedValue(false);
});

it('is only offered on an iPhone, and in an app with the native part', async () => {
  expect((await shown()).toggle()).toMatchObject({ value: false, label: 'video:album.title', subtitle: undefined });
  phone.hasModule = false;
  expect((await shown()).page.result.current).toBeNull();
  phone.hasModule = true;
  phone.os = 'android';
  expect((await shown()).page.result.current).toBeNull();
  expect(renderHook(() => useAlbum(null)).result.current).toBeNull();
});

it('has a row of its own while the phone is asked, and starts with the last answer after that', async () => {
  const mine = { album: { isOn: vi.fn().mockResolvedValue(true) } } as unknown as Archive;
  const first = renderHook(() => useAlbum(mine));
  expect(first.result.current?.rows).toMatchObject([{ kind: 'value', label: 'video:album.title', busy: true }]);
  await act(async () => {});
  expect(first.result.current?.rows).toMatchObject([{ kind: 'toggle', value: true }]);
  first.unmount();
  expect(renderHook(() => useAlbum(mine)).result.current?.rows).toMatchObject([{ kind: 'toggle', value: true }]);
  await act(async () => {});
});

it('is not there when the phone could not say', async () => {
  const locked = { album: { isOn: vi.fn().mockRejectedValue(new Error('locked')) } } as unknown as Archive;
  const { result } = renderHook(() => useAlbum(locked));
  await act(async () => {});
  expect(result.current).toBeNull();
});

it('can be turned off again', async () => {
  album.isOn.mockResolvedValue(true);
  const { flip } = await shown();
  await flip(false);
  expect(album.turnOff).toHaveBeenCalledOnce();
});

it('makes one right away with access to all photos', async () => {
  const { flip } = await shown();
  await flip(true);
  expect(album.turnOn).toHaveBeenCalledExactlyOnceWith('Boardsesh');
  expect(phone.library.ask).not.toHaveBeenCalled();
});

it('lets the phone ask when it never has', async () => {
  phone.access = 'unasked';
  phone.library.ask.mockImplementation(async () => {
    phone.access = 'all';
    return { access: 'all', chosen: [] };
  });
  const { flip } = await shown();
  await flip(true);
  expect(phone.question).toHaveBeenCalledExactlyOnceWith('linked.continue');
  expect(phone.library.ask).toHaveBeenCalledExactlyOnceWith({ readChosen: false });
  expect(album.turnOn).toHaveBeenCalledOnce();
});

it('explains itself before the phone asks, and a no there ends it', async () => {
  phone.access = 'unasked';
  phone.sure = false;
  const { flip, toggle } = await shown();
  await flip(true);
  expect(phone.library.ask).not.toHaveBeenCalled();
  expect(toggle().subtitle).toBeUndefined();
});

it.each(['limited', 'denied'])(
  'says what it needs after they answered the phone with %s, without a new question',
  async (access) => {
    phone.access = 'unasked';
    phone.library.ask.mockImplementation(async () => {
      phone.access = access;
    });
    const { page, flip, toggle } = await shown();
    await flip(true);
    expect(phone.question).toHaveBeenCalledOnce();
    expect(album.turnOn).not.toHaveBeenCalled();
    expect(toggle()).toMatchObject({ value: false, subtitle: 'video:album.needsAll' });
    expect(page.result.current?.rows[1]).toMatchObject({ kind: 'button', key: 'album-access' });
  },
);

it.each([true, false])(
  'sends nobody to Settings when somebody else manages the access, turned on: %s',
  async (isOn) => {
    phone.access = 'blocked';
    album.isOn.mockResolvedValue(isOn);
    const { page, flip, toggle } = await shown();
    if (!isOn) {
      await flip(true);
    }
    expect(phone.question).not.toHaveBeenCalled();
    expect(toggle().subtitle).toBe('video:linked.photosBlocked');
    expect(page.result.current?.rows).toHaveLength(1);
  },
);

it.each([true, false])('explains why it needs all photos, and only opens Settings for a yes: %s', async (sure) => {
  phone.access = 'limited';
  phone.sure = sure;
  const { flip } = await shown();
  await flip(true);
  expect(album.turnOn).not.toHaveBeenCalled();
  expect(phone.settings).toHaveBeenCalledTimes(sure ? 1 : 0);
});

it('says that it is paused when access was taken back, with the way to Settings', async () => {
  phone.access = 'limited';
  album.isOn.mockResolvedValue(true);
  const { page, toggle } = await shown();
  expect(toggle()).toMatchObject({ value: true, subtitle: 'video:album.paused' });
  const access = page.result.current?.rows[1];
  expect(access).toMatchObject({ kind: 'button', key: 'album-access' });
});

it('says so when it did not work, and can be tried again', async () => {
  album.turnOn.mockRejectedValueOnce(new Error('full'));
  const { toggle, flip } = await shown();
  await flip(true);
  expect(toggle()).toMatchObject({ value: false, subtitle: 'video:album.failed', disabled: false });
  await flip(true);
  expect(album.turnOn).toHaveBeenCalledTimes(2);
  expect(toggle().subtitle).toBeUndefined();
});
