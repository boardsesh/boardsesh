// @vitest-environment jsdom
// What the old tabbed profile kept in its Climbs and Sessions sub-tabs, as pushed screens off the
// one-scroll Profile (#8682): someone else's lists sit behind their profile's privacy gate, your own
// open as they are, and the link to the climbs they set shows only when there are some.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  ownership: { known: true, own: false, viewerId: 'me' as string | undefined },
  userId: 'priya' as string | string[] | undefined,
  totalCount: undefined as number | undefined,
}));
const seen = vi.hoisted(() => ({
  options: [] as Array<Record<string, unknown>>,
  pushed: [] as unknown[],
  climbsAsked: [] as Array<string | undefined>,
}));

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ userId: state.userId }),
  useNavigation: () => ({ setOptions: (options: Record<string, unknown>) => seen.options.push(options) }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: { background: '#000' } }) }));
vi.mock('../../../lib/routing/scoped-navigation', () => ({
  scopedRouter: { push: (href: unknown) => seen.pushed.push(href) },
}));
vi.mock('../../../lib/graphql/hooks/use-social', () => ({
  useUserClimbs: (userId: string | undefined) => {
    seen.climbsAsked.push(userId);
    return { data: state.totalCount === undefined ? undefined : { pages: [{ totalCount: state.totalCount }] } };
  },
}));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => createElement('p', null, 'spinner') }));
vi.mock('../../ReadableColumn', () => ({
  ReadableColumn: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('../../ShelfHeader', () => ({ SHELF_SECTION_GAP: 0 }));
vi.mock('../../TextAction', () => ({
  TextAction: ({ label, onPress }: { label: string; onPress: () => void }) =>
    createElement('button', { onClick: onPress }, label),
}));
vi.mock('../../you/ProfileClimbsTab', () => ({
  ProfileClimbsTab: ({ userId }: { userId: string }) => createElement('p', null, `climbs:${userId}`),
}));
vi.mock('../../you/SessionsTab', () => ({
  SessionsTab: ({ userId }: { userId: string }) => createElement('p', null, `sessions:${userId}`),
}));
vi.mock('../ProfileVisibilityGate', () => ({
  ProfileVisibilityGate: ({ userId, children }: { userId: string; children: ReactNode }) =>
    createElement('section', { 'data-testid': `gate:${userId}` }, children),
}));
vi.mock('../use-profile-ownership', () => ({ useProfileOwnership: () => state.ownership }));
vi.mock('../use-profile-format', () => ({
  useProfileFormat: () => ({ t: (key: string, values?: { count?: number }) => `${key}:${values?.count}` }),
}));

import { ProfileCreatedClimbsRow } from '../ProfileCreatedClimbsRow';
import { ProfileClimbsRoute, ProfileSessionsRoute } from '../ProfileListRoutes';

beforeEach(() => {
  state.ownership = { known: true, own: false, viewerId: 'me' };
  state.userId = 'priya';
  state.totalCount = undefined;
  seen.options = [];
  seen.pushed = [];
  seen.climbsAsked = [];
});

afterEach(cleanup);

describe('the profile list routes', () => {
  it("puts someone else's climbs and sessions behind their profile's privacy gate, under an opaque bar", () => {
    render(<ProfileClimbsRoute />);
    expect(screen.getByTestId('gate:priya').textContent).toBe('climbs:priya');
    expect(seen.options.at(-1)).toMatchObject({ headerTransparent: false, title: 'tabs.climbs' });

    cleanup();
    render(<ProfileSessionsRoute />);
    expect(screen.getByTestId('gate:priya').textContent).toBe('sessions:priya');
    expect(seen.options.at(-1)).toMatchObject({ headerTransparent: false, title: 'tabs.sessions' });
  });

  it('opens your own lists without the gate', () => {
    state.ownership = { known: true, own: true, viewerId: 'priya' };
    render(<ProfileSessionsRoute />);
    expect(screen.queryByTestId('gate:priya')).toBeNull();
    expect(screen.getByText('sessions:priya')).toBeTruthy();
  });

  it('asks for nothing until the viewer is known, or without one climber id', () => {
    state.ownership = { known: false, own: false, viewerId: undefined };
    render(<ProfileClimbsRoute />);
    expect(screen.getByText('spinner')).toBeTruthy();
    expect(screen.queryByText('climbs:priya')).toBeNull();

    cleanup();
    state.ownership = { known: true, own: false, viewerId: 'me' };
    state.userId = ['priya', 'someone'];
    render(<ProfileClimbsRoute />);
    expect(screen.getByText('spinner')).toBeTruthy();
  });
});

describe('ProfileCreatedClimbsRow', () => {
  it('draws nothing while the climbs load or when they set none', () => {
    const { container, rerender } = render(<ProfileCreatedClimbsRow userId="priya" />);
    expect(container.textContent).toBe('');
    state.totalCount = 0;
    rerender(<ProfileCreatedClimbsRow userId="priya" />);
    expect(container.textContent).toBe('');
    expect(seen.climbsAsked).toContain('priya');
  });

  it('counts the climbs they set and opens the list', () => {
    state.totalCount = 12;
    render(<ProfileCreatedClimbsRow userId="priya" />);
    fireEvent.click(screen.getByText('mobile.profileSummary.createdClimbs:12'));
    expect(seen.pushed).toEqual([{ pathname: '/users/[userId]/climbs', params: { userId: 'priya' } }]);
  });
});
