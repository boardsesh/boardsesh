// @vitest-environment jsdom
// Existing flow fixtures begin after the privacy choice has settled.
vi.mock('../../lib/consent-hooks', () => ({ useConsentSettled: () => true }));
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor } from '@testing-library/react';

// Controllable share-intent state. Mutate fields per test; the mocked hook reads
// them at call time.
type SharedIntent = {
  webUrl: string | null;
  text: string | null;
  files?: { path: string; mimeType: string; size: number }[] | null;
};
const shareState: { hasShareIntent: boolean; shareIntent: SharedIntent } = {
  hasShareIntent: false,
  shareIntent: { webUrl: null, text: null },
};
const resetShareIntentMock = vi.fn();
vi.mock('expo-share-intent', () => ({
  useShareIntent: () => ({ ...shareState, resetShareIntent: resetShareIntentMock }),
}));

const navigateMock = vi.fn();
const setParamsMock = vi.fn();
// Current route segments the provider reads to decide navigate vs setParams.
const segmentsState: { value: string[] } = { value: [] };
vi.mock('expo-router', () => ({
  useRouter: () => ({ navigate: navigateMock, setParams: setParamsMock }),
  useSegments: () => segmentsState.value,
}));

// In-memory AsyncStorage stand-in.
const storage = new Map<string, string>();
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (key: string) => storage.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => {
      storage.set(key, value);
    }),
    removeItem: vi.fn(async (key: string) => {
      storage.delete(key);
    }),
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

// Incoming links do not use the outbound native share sheet.
vi.mock('../highlight-share-provider', () => ({
  HighlightShareProvider: ({ children }: { children: React.ReactNode }) => children,
}));

const authState = { isAuthenticated: true };
vi.mock('../auth-provider', () => ({
  useAuth: () => authState,
}));

const showToastMock = vi.fn();
vi.mock('../toast-provider', () => ({
  useToast: () => ({ showToast: showToastMock }),
}));

// The opener and the intake have tests of their own; here it is about which way a share goes.
const receiveVideoMock = vi.fn();
vi.mock('../../lib/share-video/receive-video', () => ({
  receiveVideo: (...args: unknown[]) => receiveVideoMock(...args),
}));
const openSharedVideoMock = vi.fn();
vi.mock('../../components/share-video/use-open-shared-video', () => ({
  useOpenSharedVideo: () => openSharedVideoMock(),
}));

import { ShareTargetProvider, extractSharedLink } from '../share-target-provider';

const INSTAGRAM_LINK = 'https://instagram.com/reel/abc123';
const PENDING_SHARE_KEY = 'boardsesh_pending_share_link';

function renderProvider() {
  return render(<ShareTargetProvider>{null}</ShareTargetProvider>);
}

beforeEach(() => {
  navigateMock.mockReset();
  setParamsMock.mockReset();
  resetShareIntentMock.mockReset();
  showToastMock.mockReset();
  receiveVideoMock.mockReset();
  openSharedVideoMock.mockReset();
  storage.clear();
  segmentsState.value = [];
  shareState.hasShareIntent = false;
  shareState.shareIntent = { webUrl: null, text: null };
  authState.isAuthenticated = true;
});

describe('extractSharedLink', () => {
  it('prefers the structured webUrl', () => {
    expect(extractSharedLink({ webUrl: '  https://instagram.com/reel/x  ', text: 'ignored' })).toBe(
      'https://instagram.com/reel/x',
    );
  });

  it('pulls the first URL out of caption text when there is no webUrl', () => {
    expect(extractSharedLink({ webUrl: null, text: 'nice send https://instagram.com/reel/y 🔥' })).toBe(
      'https://instagram.com/reel/y',
    );
  });

  it('falls back from an empty webUrl to a URL in the text', () => {
    expect(extractSharedLink({ webUrl: '', text: 'see https://tiktok.com/@me/video/1' })).toBe(
      'https://tiktok.com/@me/video/1',
    );
  });

  it.each([
    ['https://www.instagram.com/reel/abc/', 'Watch “https://www.instagram.com/reel/abc/”'],
    ['https://www.instagram.com/reel/abc/', '看 https://www.instagram.com/reel/abc/。'],
    ['https://instagram.com/reel/abc/', 'https://instagram.com/reel/abc/🏋️‍♀️'],
    ['https://vm.tiktok.com/abc/', 'Watch “https://vm.tiktok.com/abc/”'],
  ])('keeps the clean link Expo inferred from %s in %s', (webUrl, text) => {
    expect(extractSharedLink({ webUrl, text })).toBe(webUrl);
  });

  it('keeps the first supported link when Expo skips a parenthesized URL', () => {
    const first = 'https://www.instagram.com/reel/first/';
    const webUrl = 'https://vm.tiktok.com/second/';
    expect(extractSharedLink({ webUrl, text: `(${first}) and ${webUrl}` })).toBe(first);
  });

  it.each([',', '、', '，', ';', '。'])('separates URLs joined by %s without a space', (separator) => {
    const webUrl = 'https://example.com/me';
    const link = 'https://www.instagram.com/reel/first/';
    expect(extractSharedLink({ webUrl, text: webUrl + separator + link })).toBe(link);
  });

  it('does not pass two adjacent URLs to the TikTok prefix validator as one link', () => {
    const first = 'https://vm.tiktok.com/first/';
    expect(extractSharedLink({ webUrl: null, text: first + ',https://instagram.com/reel/second/' })).toBe(first);
  });

  it.each(['.', ':'])('splits at %s even if Expo inferred both URLs together', (separator) => {
    const first = 'https://vm.tiktok.com/first/';
    const text = first + separator + 'https://instagram.com/reel/second/';
    expect(extractSharedLink({ webUrl: text, text })).toBe(first);
  });

  it.each(['。没问题', '—best'])('stops before adjacent caption prose %s', (suffix) => {
    const webUrl = 'https://www.instagram.com/reel/first/';
    expect(extractSharedLink({ webUrl, text: webUrl + suffix })).toBe(webUrl);
  });

  it('preserves commas inside caption URL query values even when Expo truncates the URL', () => {
    const webUrl = 'https://vm.tiktok.com/first/?tags=a';
    const link = webUrl + ',b';
    expect(extractSharedLink({ webUrl, text: 'Watch ' + link })).toBe(link);
  });

  it('also cleans a later link when Expo inferred an unrelated URL', () => {
    const webUrl = 'https://example.com/';
    const link = 'https://www.instagram.com/reel/abc/';
    expect(extractSharedLink({ webUrl, text: webUrl + ' 看 “' + link + '”🏋️‍♀️' })).toBe(link);
  });

  it('removes sentence punctuation from a bare TikTok share', () => {
    const text = 'https://vm.tiktok.com/abc/.';
    expect(extractSharedLink({ webUrl: text, text })).toBe('https://vm.tiktok.com/abc/');
  });

  it('keeps a structured iOS URL with a query intact', () => {
    const webUrl = 'https://vm.tiktok.com/abc/?share=abc.';
    expect(extractSharedLink({ webUrl, text: webUrl })).toBe(webUrl);
  });

  it('preserves query padding in a shared caption', () => {
    const link = 'https://www.instagram.com/reel/abc123/?igsh=abc==';
    expect(extractSharedLink({ webUrl: link, text: 'See ' + link })).toBe(link);
  });

  it('strips an emoji glued directly onto the URL', () => {
    expect(extractSharedLink({ webUrl: null, text: 'crushed it https://www.instagram.com/reel/abc123🔥' })).toBe(
      'https://www.instagram.com/reel/abc123',
    );
  });

  it('strips wrapping brackets and trailing sentence punctuation', () => {
    expect(extractSharedLink({ webUrl: null, text: '(https://www.instagram.com/reel/abc123).' })).toBe(
      'https://www.instagram.com/reel/abc123',
    );
  });

  it('preserves a canonical trailing slash', () => {
    expect(extractSharedLink({ webUrl: null, text: 'see https://www.instagram.com/reel/abc123/ now' })).toBe(
      'https://www.instagram.com/reel/abc123/',
    );
  });

  it('returns null when there is no URL', () => {
    expect(extractSharedLink({ webUrl: null, text: 'just words' })).toBeNull();
    expect(extractSharedLink(null)).toBeNull();
  });
});

describe('ShareTargetProvider', () => {
  it('routes a shared beta link to the picker when authenticated', async () => {
    authState.isAuthenticated = true;
    shareState.hasShareIntent = true;
    shareState.shareIntent = { webUrl: INSTAGRAM_LINK, text: null };

    renderProvider();

    await waitFor(() => {
      expect(navigateMock).toHaveBeenCalledWith({ pathname: '/share-beta', params: { link: INSTAGRAM_LINK } });
    });
    expect(resetShareIntentMock).toHaveBeenCalled();
    expect(storage.has(PENDING_SHARE_KEY)).toBe(false);
  });

  it('finds the first beta link in Android shared text even when the inferred URL is unrelated', () => {
    const webUrl = 'https://example.com/profile';
    const link = 'https://www.instagram.com/share/reel/ABC123/?igsh=xyz';
    shareState.hasShareIntent = true;
    shareState.shareIntent = { webUrl, text: ` ${webUrl}\nSee (${link}) and https://vm.tiktok.com/another/` };

    renderProvider();

    expect(navigateMock).toHaveBeenCalledExactlyOnceWith({ pathname: '/share-beta', params: { link } });
    expect(resetShareIntentMock).toHaveBeenCalledOnce();
  });

  it.each([INSTAGRAM_LINK, 'https://vm.tiktok.com/abc/'])('removes caption punctuation from an inferred %s', (link) => {
    shareState.hasShareIntent = true;
    shareState.shareIntent = { webUrl: `${link}.`, text: `Watch ${link}.` };

    renderProvider();

    expect(navigateMock).toHaveBeenCalledExactlyOnceWith({ pathname: '/share-beta', params: { link } });
  });

  it('explains plain text without a beta link and discards it', () => {
    shareState.hasShareIntent = true;
    shareState.shareIntent = { webUrl: null, text: 'just a caption' };

    renderProvider();

    expect(showToastMock).toHaveBeenCalledWith('mobile.betaVideos.urlInvalid', 'error');
    expect(resetShareIntentMock).toHaveBeenCalledOnce();
    expect(navigateMock).not.toHaveBeenCalled();
    expect(storage.has(PENDING_SHARE_KEY)).toBe(false);
  });

  it('swaps the link in place (setParams) when the share modal is already open', async () => {
    authState.isAuthenticated = true;
    segmentsState.value = ['share-beta'];
    shareState.hasShareIntent = true;
    shareState.shareIntent = { webUrl: INSTAGRAM_LINK, text: null };

    renderProvider();

    await waitFor(() => {
      expect(setParamsMock).toHaveBeenCalledWith({ link: INSTAGRAM_LINK });
    });
    // No second modal pushed — the open one is reused.
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it('stashes a shared link for replay when signed out', async () => {
    authState.isAuthenticated = false;
    shareState.hasShareIntent = true;
    shareState.shareIntent = { webUrl: INSTAGRAM_LINK, text: null };

    renderProvider();

    await waitFor(() => {
      expect(storage.get(PENDING_SHARE_KEY)).toBe(INSTAGRAM_LINK);
    });
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it('rejects a non-beta URL with a toast and does not route', async () => {
    authState.isAuthenticated = true;
    shareState.hasShareIntent = true;
    shareState.shareIntent = { webUrl: 'https://example.com/whatever', text: null };

    renderProvider();

    await waitFor(() => {
      expect(showToastMock).toHaveBeenCalledWith('mobile.betaVideos.urlInvalid', 'error');
    });
    expect(navigateMock).not.toHaveBeenCalled();
    expect(storage.has(PENDING_SHARE_KEY)).toBe(false);
  });

  it('replays a stashed link once authenticated and clears the stash', async () => {
    storage.set(PENDING_SHARE_KEY, INSTAGRAM_LINK);
    authState.isAuthenticated = true;
    shareState.hasShareIntent = false;

    renderProvider();

    await waitFor(() => {
      expect(navigateMock).toHaveBeenCalledWith({ pathname: '/share-beta', params: { link: INSTAGRAM_LINK } });
    });
    expect(storage.has(PENDING_SHARE_KEY)).toBe(false);
  });

  it('reuses the open modal (setParams) when a stashed link is replayed after login while share-beta is already open', async () => {
    storage.set(PENDING_SHARE_KEY, INSTAGRAM_LINK);
    authState.isAuthenticated = true;
    segmentsState.value = ['share-beta'];
    shareState.hasShareIntent = false;

    renderProvider();

    await waitFor(() => {
      expect(setParamsMock).toHaveBeenCalledWith({ link: INSTAGRAM_LINK });
    });
    expect(navigateMock).not.toHaveBeenCalled();
    expect(storage.has(PENDING_SHARE_KEY)).toBe(false);
  });
});

describe('a video from another app', () => {
  const clip = { path: 'content://media/7', mimeType: 'video/mp4', size: 42 };
  const share = (files: SharedIntent['files']) => {
    shareState.hasShareIntent = true;
    shareState.shareIntent = { webUrl: null, text: null, files };
  };

  it.each([
    ['signed in', true],
    ['signed out', false],
  ])('is taken in at once, %s, and never read as a link', (_who, isAuthenticated) => {
    authState.isAuthenticated = isAuthenticated;
    share([clip]);

    renderProvider();

    expect(receiveVideoMock).toHaveBeenCalledExactlyOnceWith(
      { kind: 'one', path: clip.path, bytes: 42, mimeType: 'video/mp4' },
      isAuthenticated,
    );
    expect(resetShareIntentMock).toHaveBeenCalledOnce();
    expect(showToastMock).not.toHaveBeenCalled();
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it('says so when there are two of them, instead of taking the first', () => {
    share([clip, clip]);
    renderProvider();
    expect(receiveVideoMock).toHaveBeenCalledExactlyOnceWith({ kind: 'several' }, true);
  });

  it('leaves a link alone, which carries no files', () => {
    shareState.hasShareIntent = true;
    shareState.shareIntent = { webUrl: INSTAGRAM_LINK, text: INSTAGRAM_LINK, files: null };
    renderProvider();
    expect(receiveVideoMock).not.toHaveBeenCalled();
    expect(navigateMock).toHaveBeenCalledExactlyOnceWith({ pathname: '/share-beta', params: { link: INSTAGRAM_LINK } });
  });

  it('has something on screen to open it with', () => {
    renderProvider();
    expect(openSharedVideoMock).toHaveBeenCalled();
  });
});

import { grantAnalyticsForTest } from '../../../test/consent-fixture';
beforeEach(() => grantAnalyticsForTest());
