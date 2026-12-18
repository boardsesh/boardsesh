import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  generation: 1,
  platform: 'ios',
  appState: 'active',
  authListeners: new Set<() => void>(),
  stateListeners: new Set<() => void>(),
  files: new Map<string, { contents: string; size?: number; lastModified?: number }>(),
  share: vi.fn(),
  available: vi.fn(),
  report: vi.fn(),
  sequence: 0,
}));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return mocks.platform;
    },
  },
  AppState: {
    get currentState() {
      return mocks.appState;
    },
    addEventListener: (_event: string, listener: () => void) => {
      mocks.stateListeners.add(listener);
      return { remove: () => mocks.stateListeners.delete(listener) };
    },
  },
}));
vi.mock('expo-file-system', () => {
  class File {
    uri: string;
    constructor(directory: string | { uri: string }, name?: string) {
      this.uri = typeof directory === 'string' ? directory : `${directory.uri}/${name}`;
    }
    get exists() {
      return mocks.files.has(this.uri);
    }
    get size() {
      const file = mocks.files.get(this.uri);
      return file?.size ?? file?.contents.length ?? 0;
    }
    get lastModified() {
      return mocks.files.get(this.uri)?.lastModified ?? Date.now();
    }
    write(contents: string) {
      mocks.files.set(this.uri, { contents });
    }
    moveSync(destination: File) {
      const file = mocks.files.get(this.uri);
      if (!file || destination.exists) {
        throw new Error('Cannot move');
      }
      mocks.files.delete(this.uri);
      this.uri = destination.uri;
      mocks.files.set(this.uri, file);
    }
    delete() {
      mocks.files.delete(this.uri);
    }
  }
  class Directory {
    uri: string;
    constructor(root: string, name: string) {
      this.uri = `${root}/${name}`;
    }
    exists = true;
    list() {
      return [...mocks.files.keys()].filter((uri) => uri.startsWith(`${this.uri}/`)).map((uri) => new File(uri));
    }
    create() {}
  }
  return { Paths: { cache: 'cache' }, Directory, File };
});
vi.mock('expo-crypto', () => ({ randomUUID: () => String(++mocks.sequence) }));
vi.mock('expo-sharing', () => ({ shareAsync: mocks.share, isAvailableAsync: mocks.available }));
vi.mock('../../error-reporting', () => ({ reportHandledError: mocks.report }));
vi.mock('../../auth-store', () => ({
  isAuthCredentialGenerationCurrent: (generation: number) => generation === mocks.generation,
  subscribeAuthCredentialGenerationChanges: (listener: () => void) => {
    mocks.authListeners.add(listener);
    return () => mocks.authListeners.delete(listener);
  },
}));
import { stagePickedClip } from '../../temporary-share-image';
import { shareSessionCard } from '../share-session-card';
const image = 'data:image/png;base64,cHJpdmF0ZS1jYXJk';
beforeEach(() => {
  vi.useFakeTimers();
  mocks.generation = 1;
  mocks.platform = 'ios';
  mocks.appState = 'active';
  mocks.share.mockReset().mockResolvedValue(undefined);
  mocks.available.mockReset().mockResolvedValue(true);
  mocks.files.clear();
});
afterEach(() => {
  mocks.generation += 1;
  mocks.authListeners.forEach((listener) => listener());
  vi.useRealTimers();
});

describe('temporary Reel videos', () => {
  const filename = '8d41c561-1f90-4e25-8b26-96a9aa67c9bd.mp4';
  const picked = `cache/ImagePicker/${filename}`;
  const staged = `cache/boardsesh-reel-clips/${filename}`;

  it.each([
    'file:///Photos/recording.mp4',
    'content://media/external/video/42',
    'cache/ImagePicker/other.mp4',
    `cache/ImagePicker/../${filename}`,
    `cache/ImagePicker/%2e%2e%2f${filename}`,
    `cache/ImagePicker/${filename}?download=1`,
    `cache/${filename}`,
  ])('rejects %s without moving or deleting it', (uri) => {
    mocks.files.set(uri, { contents: 'original' });
    expect(stagePickedClip(uri, 1)).toBeUndefined();
    expect([...mocks.files.keys()]).toEqual([uri]);
  });

  it.each([0, Number.NaN])('rejects and removes a clip with an invalid byte count of %s', (size) => {
    mocks.files.set(picked, { contents: 'clip', size });
    expect(stagePickedClip(picked, 1)).toBeUndefined();
    expect(mocks.files.size).toBe(0);
  });

  it.each([50 * 1024 * 1024 + 1, 512 * 1024 * 1024])(
    'stages a %i-byte clip and removes it after cancellation',
    (size) => {
      mocks.files.set(picked, { contents: 'clip', size });
      const clip = stagePickedClip(picked, 1);
      expect(clip?.uri).toBe(staged);
      expect([...mocks.files.keys()]).toEqual([staged]);
      clip?.release(false);
      expect(mocks.files.size).toBe(0);
    },
  );

  it('cleans a staged clip and a late picker response on account change', () => {
    mocks.platform = 'android';
    mocks.files.set(picked, { contents: 'clip' });
    stagePickedClip(picked, 1)?.release(true);
    mocks.generation = 2;
    mocks.authListeners.forEach((listener) => listener());
    expect(mocks.files.size).toBe(0);
    mocks.files.set(picked, { contents: 'late' });
    expect(stagePickedClip(picked, 1)).toBeUndefined();
    expect(mocks.files.size).toBe(0);
  });

  it('expires abandoned assets after restart and retains recent grants through foreground grace', async () => {
    mocks.platform = 'android';
    mocks.appState = 'background';
    const old = 'cache/boardsesh-reel-clips/older.mp4';
    const recentCard = 'cache/boardsesh-session-cards/session-before-restart.png';
    mocks.files.set(old, { contents: 'old', lastModified: Date.now() - 86_400_000 });
    mocks.files.set(staged, { contents: 'clip' });
    mocks.files.set(recentCard, { contents: 'card' });
    mocks.files.set(picked, { contents: 'unrelated' });
    vi.resetModules();
    const afterRestart = await import('../../temporary-share-image');
    await afterRestart.withTemporaryShareImage(image, 1, async () => {}, false);
    expect(mocks.files.has(old)).toBe(false);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(mocks.files.has(staged)).toBe(true);
    expect(mocks.files.has(recentCard)).toBe(true);
    mocks.appState = 'active';
    mocks.stateListeners.forEach((listener) => listener());
    await vi.advanceTimersByTimeAsync(60_000);
    expect([...mocks.files.keys()]).toEqual([picked]);
  });
});

describe('private session card share files', () => {
  it('hands a PNG to the OS and cleans it after the iOS chooser closes', async () => {
    mocks.share.mockImplementation(async (uri: string) => {
      expect(mocks.files.get(uri)?.contents).toBe('cHJpdmF0ZS1jYXJk');
    });
    await shareSessionCard(image, 'Save or share', 1);
    expect(mocks.share).toHaveBeenCalledWith(expect.stringMatching(/\.png$/), {
      mimeType: 'image/png',
      UTI: 'public.png',
      dialogTitle: 'Save or share',
    });
    expect(mocks.files.size).toBe(0);
  });
  it('rejects a card generated under a previous login before writing or sharing it', async () => {
    mocks.generation = 2;
    await expect(shareSessionCard(image, 'Save', 1)).rejects.toThrow('Integration account changed');
    expect(mocks.files.size).toBe(0);
    expect(mocks.share).not.toHaveBeenCalled();
  });
  it('cleans a pending share immediately when the account changes', async () => {
    const chooser = Promise.withResolvers<void>();
    mocks.share.mockReturnValue(chooser.promise);
    const pending = shareSessionCard(image, 'Save', 1);
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.files.size).toBe(1);
    mocks.generation = 2;
    mocks.authListeners.forEach((listener) => listener());
    expect(mocks.files.size).toBe(0);
    chooser.resolve();
    await pending;
  });
  it('keeps an Android receiver’s file until the app returns and its grace period ends', async () => {
    mocks.platform = 'android';
    mocks.appState = 'background';
    await shareSessionCard(image, 'Save', 1);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(mocks.files.size).toBe(1);
    mocks.appState = 'active';
    mocks.stateListeners.forEach((listener) => listener());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.files.size).toBe(0);
  });
  it('does not leave files when the OS cannot share or the image is invalid', async () => {
    mocks.available.mockResolvedValue(false);
    await expect(shareSessionCard(image, 'Save', 1)).rejects.toThrow('Image sharing unavailable');
    await expect(shareSessionCard('https://public.example/card.png', 'Save', 1)).rejects.toThrow(
      'Invalid session card',
    );
    expect(mocks.files.size).toBe(0);
    expect(mocks.share).not.toHaveBeenCalled();
  });
});
