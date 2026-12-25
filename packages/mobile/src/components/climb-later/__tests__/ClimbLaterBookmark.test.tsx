// @vitest-environment jsdom
// The bookmark on someone else's climb, down to the store and the request.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { climbLaterStore } from '@boardsesh/climb-actions';
import { ADD_CLIMB_LATER, REMOVE_CLIMB_LATER } from '@boardsesh/graphql/operations';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  showToast: vi.fn(),
  push: vi.fn(),
  announce: vi.fn(),
  hapticSelection: vi.fn(),
  track: vi.fn(),
  drawn: [] as string[],
}));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => null }));
vi.mock('../../../hooks/climb-later-offline-writes', () => ({}));
vi.mock('../../../hooks/use-offline-mutations', () => ({ scheduleDrain: vi.fn() }));
vi.mock('../../../offline/offline-write-transport', () => ({ offlineWriteFetch: vi.fn() }));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request: mocks.request }) }));
vi.mock('../../../lib/analytics', () => ({ track: mocks.track }));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: mocks.announce }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: mocks.hapticSelection }));
const toast = { showToast: mocks.showToast };
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => toast }));
const router = { push: mocks.push };
const navigationRef = {
  isReady: () => true,
  getCurrentRoute: () => ({ name: 'index' }),
  getRootState: () => ({ key: 'app', index: 0, routes: [{ name: '(tabs)' }] }),
};
vi.mock('expo-router', () => ({ useRouter: () => router, useNavigationContainerRef: () => navigationRef }));
vi.mock('../../../hooks/use-tell', () => ({ useTell: () => vi.fn() }));
const translation = { t: (key: string) => key };
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));
vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { tertiaryLabel: 'quiet' }, brandColors: { primary: 'violet' } }),
}));
vi.mock('../../Icon', () => ({
  Icon: ({ name, color }: { name: string; color: string }) => createElement('i', { 'data-icon': `${name} ${color}` }),
}));
type SurfaceProps = {
  children?: ReactNode;
  onPress?: () => void;
  testID?: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityElementsHidden?: boolean;
  importantForAccessibility?: string;
  accessibilityState?: { selected?: boolean };
};
vi.mock('../../PressableSurface', () => ({
  PressableSurface: (props: SurfaceProps) => {
    mocks.drawn.push(props.accessibilityLabel ?? 'row');
    return createElement(
      'button',
      {
        onClick: props.onPress,
        'data-testid': props.testID,
        'aria-label': props.accessibilityLabel,
        'aria-pressed': props.accessibilityState?.selected,
        'data-hidden': `${props.accessibilityElementsHidden} ${props.importantForAccessibility}`,
        title: props.accessibilityHint,
      },
      props.children,
    );
  },
}));

import { resetBookmarkToastsForTests } from '../../../lib/climb-later/bookmark-toasts';
import { startClimbLaterSession } from '../../../lib/climb-later/climb-later-session';
import { smartPlaylistHref } from '../../../lib/smart-playlists';
import { ClimbLaterCardBookmark, ClimbLaterRowBookmark } from '../ClimbLaterBookmark';

const target = (climbUuid: string) => ({ boardType: 'kilter', climbUuid, angle: 35, isMirror: true });
const ONE = target('one');
const row = (props: Partial<Parameters<typeof ClimbLaterRowBookmark>[0]> = {}) => (
  <ClimbLaterRowBookmark target={ONE} source="session" climberId="someone" {...props} />
);
const button = () => screen.getByTestId('climb-later-bookmark');
const icon = () => button().querySelector('i')?.getAttribute('data-icon');
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
const toasts = () => mocks.showToast.mock.calls.map(([words]) => words as string);

let end: () => void;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.drawn.length = 0;
  mocks.request.mockReset().mockResolvedValue({});
  resetBookmarkToastsForTests(null);
  end = startClimbLaterSession({ userId: 'viewer', queryClient: new QueryClient(), offlineEnabled: () => false });
  climbLaterStore.replaceAll([], climbLaterStore.getWriteStamp());
});
afterEach(() => {
  vi.useRealTimers();
  end();
});

describe('who gets a bookmark', () => {
  it("draws an outline on someone else's climb and fills it once it is saved", async () => {
    render(row());
    expect(icon()).toBe('save quiet');
    fireEvent.click(button());
    expect(icon()).toBe('saved.fill violet');
    await settle();
    expect(mocks.request).toHaveBeenCalledExactlyOnceWith(ADD_CLIMB_LATER, {
      input: expect.objectContaining(ONE),
    });
    expect(mocks.track).toHaveBeenLastCalledWith('Climb Later Toggled', { action: 'added', source: 'session' });
  });

  it('draws one when nobody knows who climbed it', () => {
    render(row({ climberId: null }));
    expect(button()).toBeDefined();
  });

  it('never draws one on your own climb, and keeps its place only in a mixed list', () => {
    const { container, rerender } = render(row({ climberId: 'viewer' }));
    expect(container.innerHTML).toBe('');
    rerender(row({ climberId: 'viewer', keepsPlace: true }));
    expect(screen.queryByTestId('climb-later-bookmark')).toBeNull();
    expect(screen.getByTestId('climb-later-bookmark-space')).toBeDefined();
    rerender(<ClimbLaterCardBookmark target={ONE} source="feed" climberId="viewer" climbName="Left Hand First" />);
    expect(container.innerHTML).toBe('');
  });

  it.each([
    ['signed out or still loading', () => climbLaterStore.reset()],
    ['on a server without Climb later', () => climbLaterStore.markUnsupported()],
  ])('draws nothing %s, not even the empty place', (_name, arrange) => {
    arrange();
    const { container } = render(
      <>
        {row()}
        {row({ climberId: 'viewer', keepsPlace: true })}
        <ClimbLaterCardBookmark target={ONE} source="feed" climberId="someone" climbName="Left Hand First" />
      </>,
    );
    expect(container.innerHTML).toBe('');
  });
});

describe('what a tap says', () => {
  it('shows a toast for the first three saves on a phone, then only fills', () => {
    const uuids = ['one', 'two', 'three', 'four'];
    render(
      <>
        {uuids.map((uuid) => (
          <ClimbLaterRowBookmark key={uuid} target={target(uuid)} source="logbook" climberId="someone" />
        ))}
      </>,
    );
    for (const each of screen.getAllByTestId('climb-later-bookmark')) {
      fireEvent.click(each);
    }
    expect(climbLaterStore.getCount()).toBe(4);
    expect(toasts()).toEqual(Array(3).fill('climbLater.savedTo'));
    expect(mocks.hapticSelection).toHaveBeenCalledOnce();
    expect(mocks.announce).toHaveBeenCalledExactlyOnceWith('climbLater.savedTo');
    const action = mocks.showToast.mock.lastCall?.[3] as { label: string; onPress(): void };
    expect(action.label).toBe('climbLater.seeList');
    action.onPress();
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith(smartPlaylistHref('CLIMB_LATER', 'logbook'), {
      withAnchor: true,
    });
  });

  it('takes the climb off again on a quick double tap, and does not leave the save on screen', async () => {
    render(row());
    fireEvent.click(button());
    fireEvent.click(button());
    expect(icon()).toBe('save quiet');
    expect(toasts()).toEqual(['climbLater.savedTo', 'climbLater.removedFrom']);
    await settle();
    expect(mocks.request.mock.calls.map(([document]) => document)).toEqual([ADD_CLIMB_LATER, REMOVE_CLIMB_LATER]);
    expect(climbLaterStore.getSave(ONE)).toBeUndefined();
  });

  it('takes a climb off without a toast once the toast of its save is gone', () => {
    vi.useFakeTimers();
    render(row());
    fireEvent.click(button());
    vi.advanceTimersByTime(5001);
    fireEvent.click(button());
    expect(climbLaterStore.getSave(ONE)).toBeUndefined();
    expect(toasts()).toEqual(['climbLater.savedTo']);
    expect(mocks.announce).toHaveBeenLastCalledWith('climbLater.removedFrom');
  });

  it('always says why a save was lost', async () => {
    mocks.request.mockRejectedValue(new Error('offline'));
    render(row());
    fireEvent.click(button());
    await settle();
    expect(icon()).toBe('save quiet');
    expect(mocks.showToast).toHaveBeenLastCalledWith('climbLater.errors.failed', 'error');
  });
});

describe('a screen reader', () => {
  it("skips the row's bookmark, because the row's menu has the action", () => {
    render(row());
    expect(button().getAttribute('data-hidden')).toBe('true no-hide-descendants');
  });

  it('reads it on a row with no menu, and on a card, with the climb and whether it is saved', () => {
    const { rerender } = render(row({ spokenName: 'Left Hand First' }));
    expect(button().getAttribute('data-hidden')).toBe('false auto');
    expect(button().getAttribute('aria-label')).toBe('climbLater.title, Left Hand First');
    rerender(<ClimbLaterCardBookmark target={ONE} source="feed" climberId="someone" climbName="Left Hand First" />);
    expect(button().getAttribute('data-hidden')).toBe('false auto');
    expect(button().getAttribute('aria-label')).toBe('climbLater.title, Left Hand First');
    expect(button().getAttribute('title')).toBe('climbLater.hint');
    expect(button().getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(button());
    expect(button().getAttribute('aria-pressed')).toBe('true');
  });
});

it('renders again only the bookmarks of the climb that was saved, in a list of 500', () => {
  // Two people logged climb 7.
  const uuids = [...Array.from({ length: 499 }, (_, index) => `climb-${index}`), 'climb-7'];
  render(
    <>
      {uuids.map((uuid, index) => (
        <ClimbLaterRowBookmark
          key={`${uuid}-${index}`}
          target={target(uuid)}
          source="session"
          climberId="someone"
          spokenName={`${uuid}/${index}`}
        />
      ))}
    </>,
  );
  expect(mocks.drawn).toHaveLength(500);
  mocks.drawn.length = 0;
  fireEvent.click(screen.getAllByTestId('climb-later-bookmark')[7]);
  expect(mocks.drawn).toEqual(['climbLater.title, climb-7/7', 'climbLater.title, climb-7/499']);
});
