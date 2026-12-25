// @vitest-environment jsdom
// A link and a video, one after the other, on an iPhone. expo-share-intent is the real one here: what
// matters is what it asks for, and when. Only its Swift half is played, the way the patched file answers.
import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Share = { fragment: 'weburl' | 'media'; answer: object };

const { phone, navigate, receiveVideo } = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    phone: {
      /** What the share extension left. One key, whatever kind of share it is. */
      left: null as Share | null,
      answers: [] as string[],
      url: null as string | null,
      listeners,
      onChange: (_event: { value: string }) => {},
      onAppState: (_state: string) => {},
    },
    navigate: vi.fn(),
    receiveVideo: vi.fn(),
  };
});

vi.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: (_name: string, listener: (state: string) => void) => {
      phone.onAppState = listener;
      return { remove: () => {} };
    },
  },
  Platform: { OS: 'ios' },
}));
vi.mock('expo-constants', () => ({ default: { expoConfig: { scheme: 'com.boardsesh.app' } } }));
vi.mock('expo-linking', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    useLinkingURL: () =>
      useSyncExternalStore(
        (listener) => {
          phone.listeners.add(listener);
          return () => phone.listeners.delete(listener);
        },
        () => phone.url,
      ),
  };
});
vi.mock('expo-share-intent/build/ExpoShareIntentModule', () => ({
  default: {
    addListener: (name: string, listener: typeof phone.onChange) => {
      if (name === 'onChange') {
        phone.onChange = listener;
      }
      return { remove: () => {} };
    },
    getShareIntent: async (url: string) => {
      const { left } = phone;
      const isIts = left !== null && url.endsWith(`#${left.fragment}`);
      phone.answers.push(isIts ? left.fragment : 'empty');
      if (isIts) {
        // The answer is an event of its own, so it finds the listener of a provider that asks as it mounts.
        await Promise.resolve();
        phone.onChange({ value: JSON.stringify(left.answer) });
      }
    },
    clearShareIntent: () => {
      phone.left = null;
    },
  },
}));

vi.mock('expo-router', () => ({ useRouter: () => ({ navigate, setParams: () => {} }), useSegments: () => [] }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../toast-provider', () => ({ useToast: () => ({ showToast: () => {} }) }));
vi.mock('../highlight-share-provider', () => ({
  HighlightShareProvider: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('../../lib/consent-hooks', () => ({ useConsentSettled: () => true }));
vi.mock('../../lib/consent-state', () => ({ getConsentSnapshot: () => ({ settled: true }) }));
vi.mock('../../lib/consent-navigation', () => ({ deferConsentDestination: () => false }));
vi.mock('../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../lib/share-video/receive-video', () => ({ receiveVideo }));
vi.mock('../../components/share-video/use-open-shared-video', () => ({ useOpenSharedVideo: () => {} }));

import { ShareTargetProvider } from '../share-target-provider';

const REEL = 'https://www.instagram.com/reel/abc/';
const FILE = 'file:///group/shared-videos/1798000000000-0b9f6c1e-4e34-4f6e-9a65-0d3a0c5f1a11.mov';
const link: Share = { fragment: 'weburl', answer: { weburls: [{ url: REEL, meta: '{}' }], type: 'weburl' } };
const video: Share = {
  fragment: 'media',
  answer: { files: [{ path: FILE, mimeType: 'video/quicktime', fileSize: 5 }], type: 'media' },
};

/** The extension writes the share and opens the app, which was in the background. */
async function share(from: Share) {
  phone.left = from;
  await act(async () => {
    // The app hears that it is in front before React has drawn with the new address.
    phone.url = `com.boardsesh.app://dataUrl=com.boardsesh.appShareKey#${from.fragment}`;
    phone.onAppState('active');
    phone.listeners.forEach((listener) => listener());
  });
}

beforeEach(() => {
  Object.assign(phone, { left: null, answers: [], url: null });
  navigate.mockClear();
  receiveVideo.mockClear();
});

describe('sharing two kinds of thing after each other', () => {
  it('takes a video in after a link', async () => {
    render(<ShareTargetProvider>{null}</ShareTargetProvider>);
    await share(link);
    expect(navigate).toHaveBeenCalledExactlyOnceWith({ pathname: '/share-beta', params: { link: REEL } });

    phone.answers = [];
    await share(video);
    // First with the address of the link, which Swift must survive and leave the video for.
    expect(phone.answers).toEqual(['empty', 'media']);
    expect(receiveVideo).toHaveBeenCalledExactlyOnceWith(
      { kind: 'one', path: FILE, bytes: 5, mimeType: 'video/quicktime' },
      true,
    );
    expect(navigate).toHaveBeenCalledOnce();
  });

  it('opens a link after a video', async () => {
    render(<ShareTargetProvider>{null}</ShareTargetProvider>);
    await share(video);
    phone.answers = [];
    await share(link);
    expect(phone.answers).toEqual(['empty', 'weburl']);
    expect(receiveVideo).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledExactlyOnceWith({ pathname: '/share-beta', params: { link: REEL } });
  });

  it('has nothing left of a link for the app after a restart, which is why an update waits', async () => {
    const start = () => act(async () => render(<ShareTargetProvider>{null}</ShareTargetProvider>));
    phone.left = link;
    phone.url = 'com.boardsesh.app://dataUrl=com.boardsesh.appShareKey?nonce=1#weburl';
    const beforeRestart = await start();
    expect(navigate).toHaveBeenCalledExactlyOnceWith({ pathname: '/share-beta', params: { link: REEL } });
    beforeRestart.unmount();

    // The address stays the same. The share that belongs to it went when JS read it.
    await start();
    expect(phone.answers).toEqual(['weburl', 'empty']);
    expect(navigate).toHaveBeenCalledOnce();
  });
});
