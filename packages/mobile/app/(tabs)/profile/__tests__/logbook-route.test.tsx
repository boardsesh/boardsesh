// @vitest-environment jsdom
// The first one-scroll build's `/profile/logbook`: with the flag on an old link opens the Logbook screen
// on the scope it named; with it off the route is what it was.
import { cleanup, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  choice: true,
  viewer: { known: true, id: 'me' as string | undefined },
  params: { period: 'month', month: '2026-11' } as Record<string, string>,
  redirects: [] as unknown[],
  logbookTabs: [] as Array<{ userId: string | undefined }>,
}));

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('expo-router', () => ({
  Redirect: ({ href }: { href: unknown }) => {
    state.redirects.push(href);
    return null;
  },
  useLocalSearchParams: () => state.params,
}));
vi.mock('../../../../src/lib/profile-summary/use-profile-summary-choice', () => ({
  useProfileSummaryChoice: () => state.choice,
}));
vi.mock('../../../../src/components/profile/use-profile-ownership', () => ({ useProfileViewer: () => state.viewer }));
vi.mock('../../../../src/lib/graphql/hooks', () => ({ useProfile: () => ({ data: { id: 'me' } }) }));
vi.mock('../../../../src/providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../../src/components/ActivityIndicator', () => ({
  ActivityIndicator: () => createElement('p', null, 'spinner'),
}));
vi.mock('../../../../src/components/ReadableColumn', () => ({
  ReadableColumn: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('../../../../src/components/you/LogbookTab', () => ({
  LogbookTab: ({ userId }: { userId: string | undefined }) => {
    state.logbookTabs.push({ userId });
    return null;
  },
}));

import ProfileLogbookRoute from '../logbook';

beforeEach(() => {
  state.choice = true;
  state.viewer = { known: true, id: 'me' };
  state.redirects = [];
  state.logbookTabs = [];
});

afterEach(cleanup);

describe('/profile/logbook', () => {
  it('opens your Logbook screen on the month the link named', () => {
    render(<ProfileLogbookRoute />);
    expect(state.redirects).toEqual([
      {
        pathname: '/(tabs)/profile/users/[userId]/logbook',
        params: { userId: 'me', source: 'deep_link', period: 'month', month: '2026-11' },
      },
    ]);
    expect(state.logbookTabs).toEqual([]);
  });

  it('waits on a spinner while the session restores', () => {
    state.viewer = { known: false, id: undefined };
    const { getByText } = render(<ProfileLogbookRoute />);
    expect(getByText('spinner')).toBeTruthy();
    expect(state.redirects).toEqual([]);
  });

  it('keeps the old full logbook with the flag off', () => {
    state.choice = false;
    render(<ProfileLogbookRoute />);
    expect(state.redirects).toEqual([]);
    expect(state.logbookTabs).toEqual([{ userId: 'me' }]);
  });
});
