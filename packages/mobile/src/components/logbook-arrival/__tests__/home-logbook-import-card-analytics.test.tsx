// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, renderHook } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  enabled: true,
  shownSetting: true,
  state: null as HomeLogbookCardState | null,
  push: vi.fn(),
  shown: vi.fn(),
  tapped: vi.fn(),
  viewProps: null as { onPress?: () => void } | null,
}));

vi.mock('../../../lib/logbook-import/logbook-import-flag', () => ({
  useLogbookImportOnboardingEnabled: () => mocks.enabled,
}));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../settings', () => ({ useSetting: () => [mocks.shownSetting] }));
vi.mock('../../../lib/logbook-import/use-logbook-imports', () => ({
  useLogbookImports: () => ({ rows: [], dataUpdatedAt: 0, isLoading: false }),
  useLogbookArrivals: () => ({ arrivals: [], loading: false }),
}));
vi.mock('../../../lib/logbook-import/logbook-import-state', () => ({
  logbookArrivalCandidates: () => [],
  selectHomeLogbookCard: () => mocks.state,
}));
vi.mock('../../../lib/logbook-import/arrival-replay-model', () => ({ arrivalHeadline: () => ({ count: 1 }) }));
vi.mock('../../../lib/logbook-import/logbook-import-analytics', () => ({
  trackLogbookImportCardShown: mocks.shown,
  trackLogbookImportCardTapped: mocks.tapped,
}));
vi.mock('../../../lib/routing/scoped-navigation', () => ({ useScopedRouter: () => ({ push: mocks.push }) }));
vi.mock('../../../hooks/use-reduce-motion', () => ({ useReduceMotion: () => false }));
vi.mock('../../../lib/format-relative-time', () => ({ formatRelativeTime: () => 'now' }));
vi.mock('../../../lib/playlists/board-details-for-playlist', () => ({ getBoardConfigForPlaylist: () => null }));
vi.mock('@boardsesh/board-config', () => ({ formatBoardDisplayName: (name: string) => name }));
vi.mock('../HomeLogbookImportCardView', () => ({
  HomeLogbookImportCardView: (props: { onPress?: () => void }) => {
    mocks.viewProps = props;
    return null;
  },
}));

import { HomeLogbookImportCard, useHomeLogbookImportNotice } from '../HomeLogbookImportCard';
import type { HomeLogbookCardState } from '../../../lib/logbook-import/logbook-import-state';

const COPYING: HomeLogbookCardState = {
  kind: 'copying',
  boardType: 'kilter',
  startedAt: '2026-12-01T00:00:00Z',
  stale: false,
};
// Only the fields the card reads; the rest of an arrival does not reach analytics.
const DONE = {
  kind: 'done',
  boardType: 'kilter',
  arrival: { hardestSend: null, goToClimb: null, firstClimbedAt: null },
} as unknown as HomeLogbookCardState;
describe('HomeLogbookImportCard analytics', () => {
  beforeEach(() => {
    mocks.enabled = true;
    mocks.shownSetting = true;
    mocks.state = null;
    mocks.viewProps = null;
    mocks.push.mockReset();
    mocks.shown.mockReset();
    mocks.tapped.mockReset();
  });

  it('counts the copying card as shown in its own state', () => {
    render(<HomeLogbookImportCard state={COPYING} />);
    expect(mocks.shown).toHaveBeenCalledExactlyOnceWith('home', 'kilter', 'copying');
  });

  it('counts a tap on the landed card and opens the replay as from the Home card', () => {
    render(<HomeLogbookImportCard state={DONE} />);
    expect(mocks.shown).toHaveBeenCalledWith('home', 'kilter', 'done');
    act(() => mocks.viewProps?.onPress?.());
    expect(mocks.tapped).toHaveBeenCalledExactlyOnceWith('home', 'kilter', 'done');
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith({
      pathname: '/logbook-arrival',
      params: { board: 'kilter', source: 'home_card' },
    });
  });

  it('counts nothing for a notice Home weighs but does not draw', () => {
    mocks.state = DONE;
    const { result } = renderHook(() => useHomeLogbookImportNotice());
    expect(result.current).toEqual({ status: 'show', notice: DONE });
    expect(mocks.shown).not.toHaveBeenCalled();
  });
});
