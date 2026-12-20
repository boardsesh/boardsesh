// @vitest-environment jsdom
// Your own one-scroll Profile tab (#8682): the page under the chrome, the Logbook bar button opening the
// scope on screen, and old `?tab=` links opening where that sub-tab's content lives now.
import { act, cleanup, render } from '@testing-library/react';
import { createElement, useImperativeHandle, type ReactNode, type Ref } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({
  tab: undefined as string | string[] | undefined,
  calls: [] as Array<[string, ...unknown[]]>,
}));
const viewer = vi.hoisted(() => ({ known: true, id: 'me' as string | undefined }));
const seen = vi.hoisted(() => ({
  screens: [] as Array<{ userId: string | undefined; mode: string }>,
  chrome: [] as Array<{ hideTabs?: boolean; onOpenLogbook?: () => void }>,
  opened: [] as string[],
}));

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0 }) }));
vi.mock('expo-router', () => ({
  router: {
    setParams: (params: Record<string, unknown>) => {
      nav.calls.push(['setParams', params]);
      nav.tab = params.tab as string | undefined;
    },
    push: (...args: unknown[]) => nav.calls.push(['push', ...args]),
  },
  useLocalSearchParams: () => ({ tab: nav.tab }),
}));
vi.mock('../../../hooks/use-native-root-header', () => ({ useNativeRootHeader: () => true }));
vi.mock('../../../hooks/use-scroll-edge-backdrop', () => ({
  useScrollEdgeBackdrop: () => ({ list: undefined, backdrop: undefined }),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: { background: '#000' } }) }));
vi.mock('../../ReadableColumn', () => ({
  ReadableColumn: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('../use-profile-ownership', () => ({ useProfileViewer: () => ({ ...viewer }) }));
vi.mock('../../you/ProfileTopChrome', () => ({
  ProfileTopChrome: (props: { hideTabs?: boolean; onOpenLogbook?: () => void }) => {
    seen.chrome.push(props);
    return null;
  },
}));
vi.mock('../ProfileScreen', () => ({
  ProfileScreen: ({
    ref,
    userId,
    mode,
  }: {
    ref?: Ref<{ openLogbook: (source: string) => void }>;
    userId: string | undefined;
    mode: string;
  }) => {
    useImperativeHandle(ref, () => ({ openLogbook: (source: string) => seen.opened.push(source) }), []);
    seen.screens.push({ userId, mode });
    return null;
  },
}));

import { OwnProfileTab } from '../OwnProfileTab';

const lastChrome = () => seen.chrome.at(-1);

beforeEach(() => {
  nav.tab = undefined;
  nav.calls = [];
  viewer.known = true;
  viewer.id = 'me';
  seen.screens = [];
  seen.chrome = [];
  seen.opened = [];
});

afterEach(cleanup);

describe('OwnProfileTab', () => {
  it('draws your page under the chrome with no segmented control, offline included', () => {
    // The id on the device: the profile query never answers offline.
    viewer.id = 'stored-me';
    render(<OwnProfileTab />);
    expect(seen.screens.at(-1)).toEqual({ userId: 'stored-me', mode: 'self' });
    expect(lastChrome()?.hideTabs).toBe(true);
  });

  it('opens the Logbook from the bar button as profile_bar', () => {
    render(<OwnProfileTab />);
    act(() => lastChrome()?.onOpenLogbook?.());
    expect(seen.opened).toEqual(['profile_bar']);
  });

  it('has no Logbook button until it knows whose logbook to open', () => {
    viewer.known = false;
    viewer.id = undefined;
    render(<OwnProfileTab />);
    expect(lastChrome()?.onOpenLogbook).toBeUndefined();
  });

  it('opens an old ?tab=logbook link as your Logbook screen, clearing the param first', () => {
    nav.tab = 'logbook';
    render(<OwnProfileTab />);
    expect(nav.calls).toEqual([
      ['setParams', { tab: undefined }],
      ['push', { pathname: '/(tabs)/profile/users/[userId]/logbook', params: { userId: 'me', source: 'deep_link' } }],
    ]);
  });

  it('sends ?tab=created to My climbs in Discover', () => {
    nav.tab = 'created';
    render(<OwnProfileTab />);
    expect(nav.calls.at(-1)).toEqual([
      'push',
      {
        pathname: '/(tabs)/discover/smart/[type]',
        params: { type: 'CREATED_CLIMBS', source: 'other', segment: 'published' },
      },
      { withAnchor: true },
    ]);
  });

  it('waits for a restoring session before opening a link that needs your id', () => {
    nav.tab = 'social';
    viewer.known = false;
    viewer.id = undefined;
    const { rerender } = render(<OwnProfileTab />);
    expect(nav.calls).toEqual([]);

    viewer.known = true;
    viewer.id = 'me';
    rerender(<OwnProfileTab />);
    expect(nav.calls.at(-1)).toEqual([
      'push',
      { pathname: '/(tabs)/profile/users/connections', params: { userId: 'me', mode: 'followers' } },
    ]);
  });

  it('stays on the top of the Profile for ?tab=progress, and only clears it', () => {
    nav.tab = 'progress';
    render(<OwnProfileTab />);
    expect(nav.calls).toEqual([['setParams', { tab: undefined }]]);
  });
});
