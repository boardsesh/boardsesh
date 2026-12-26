import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockStorage = new Map<string, string>();
const disk = { isFull: false };
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => mockStorage.get(key),
    set: (key: string, value: string) => {
      if (disk.isFull) {
        throw new Error('disk full');
      }
      mockStorage.set(key, value);
    },
    remove: (key: string) => mockStorage.delete(key),
    clearAll: () => mockStorage.clear(),
  }),
}));

const OLDER = { version: 1, order: ['next'], visible: { next: false } } as const;

async function launch(readOlder: () => typeof OLDER | null = () => OLDER) {
  vi.resetModules();
  const settings = await import('../hooks');
  const { importSettingOnce } = await import('../import-once');
  return { ...settings, readChoice: importSettingOnce('miniPlayerButtonsV2', readOlder) };
}

beforeEach(() => {
  mockStorage.clear();
  disk.isFull = false;
});

describe('importSettingOnce', () => {
  it('fills a new key from the older one, once', async () => {
    expect((await launch()).readChoice()).toEqual(OLDER);
    const readAgain = vi.fn(() => null);
    expect((await launch(readAgain)).readChoice()).toEqual(OLDER);
    expect(readAgain).not.toHaveBeenCalled();
  });

  it('never fills a key that holds null', async () => {
    mockStorage.set('miniPlayerButtonsV2', 'null');
    expect((await launch()).readChoice()).toBeNull();
  });

  it('keeps the imported choice for this launch when it cannot be written, until the climber changes it', async () => {
    disk.isFull = true;
    const { readChoice, setSetting } = await launch();
    expect(mockStorage.size).toBe(0);
    expect(readChoice()).toEqual(OLDER);
    disk.isFull = false;
    setSetting('miniPlayerButtonsV2', null);
    expect(readChoice()).toBeNull();
  });

  it('lets a reset of every setting through', async () => {
    disk.isFull = true;
    const { readChoice, resetAllSettings } = await launch();
    disk.isFull = false;
    resetAllSettings();
    expect(readChoice()).toBeNull();
  });

  it('leaves the defaults when the older record cannot be read', async () => {
    const { readChoice } = await launch(() => {
      throw new Error('unreadable');
    });
    expect(readChoice()).toBeNull();
  });
});
