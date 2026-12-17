import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  generation: 1,
  platform: 'ios',
  appState: 'active',
  authListeners: new Set<() => void>(),
  stateListeners: new Set<() => void>(),
  files: new Map<string, { exists: boolean; contents: string }>(),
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
vi.mock('expo-file-system', () => ({
  Paths: { cache: 'cache' },
  Directory: class {
    uri: string;
    constructor(root: string, name: string) {
      this.uri = `${root}/${name}`;
    }
    exists = true;
    delete() {
      mocks.files.clear();
    }
    create() {}
  },
  File: class {
    uri: string;
    constructor(directory: unknown, name?: string) {
      this.uri = typeof directory === 'string' ? directory : `cache/${name}`;
    }
    get exists() {
      return mocks.files.get(this.uri)?.exists ?? false;
    }
    write(contents: string) {
      mocks.files.set(this.uri, { exists: true, contents });
    }
    delete() {
      mocks.files.delete(this.uri);
    }
  },
}));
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
import { trackPickedClip } from '../../temporary-share-image';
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

describe('private session card share files', () => {
  it('removes only a temporary video exported by ImagePicker, never the original', () => {
    const clip = 'cache/ImagePicker/ab-cd.mp4';
    mocks.files.set(clip, { exists: true, contents: 'clip' });
    expect(trackPickedClip('file:///Photos/recording.mp4', 1)).toBeUndefined();
    expect(trackPickedClip('cache/ImagePicker/../other.mp4', 1)).toBeUndefined();
    trackPickedClip(clip, 1)?.(false);
    expect(mocks.files.has(clip)).toBe(false);
  });

  it('retains only a successfully shared clip through the Android grace period', async () => {
    mocks.platform = 'android';
    const clip = 'cache/ImagePicker/ab-cd.mp4';
    mocks.files.set(clip, { exists: true, contents: 'clip' });
    trackPickedClip(clip, 1)?.(true);
    expect(mocks.files.has(clip)).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.files.has(clip)).toBe(false);
  });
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
