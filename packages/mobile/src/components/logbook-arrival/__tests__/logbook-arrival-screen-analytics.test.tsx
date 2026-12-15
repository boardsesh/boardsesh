// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render } from '@testing-library/react';

type ViewProps = { pageIndex: number; onNext: () => void; onClose: () => void };

const mocks = vi.hoisted(() => ({
  params: { board: 'kilter', source: 'push' } as { board?: string; source?: string },
  flagOn: true,
  arrival: { seenAt: null } as { seenAt: string | null } | null,
  pageCount: 3,
  track: vi.fn(),
  markSeen: vi.fn(),
  router: { back: vi.fn(), replace: vi.fn(), canGoBack: () => true },
  view: null as ViewProps | null,
}));

vi.mock('expo-router', () => ({ router: mocks.router, useLocalSearchParams: () => mocks.params }));
vi.mock('@boardsesh/board-config', () => ({
  formatBoardDisplayName: (name: string) => name,
  toBoardName: (name: string | undefined) => (name === 'kilter' || name === 'tension' ? name : null),
}));
vi.mock('../../../lib/analytics', () => ({ track: mocks.track }));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'v' }) }));
vi.mock('../../../hooks/use-reduce-motion', () => ({ useReduceMotion: () => true }));
vi.mock('../../../lib/logbook-import/arrival-replay-model', () => ({
  buildArrivalReplay: () => Array.from({ length: mocks.pageCount }, (_, index) => ({ kind: `page-${index}` })),
}));
vi.mock('../../../lib/logbook-import/logbook-import-flag', () => ({
  useLogbookImportOnboardingEnabled: () => mocks.flagOn,
}));
vi.mock('../../../lib/logbook-import/use-logbook-imports', () => ({
  useLogbookArrival: () => ({ data: mocks.arrival, isPending: false, isError: false, refetch: vi.fn() }),
  useMarkLogbookArrivalSeen: () => mocks.markSeen,
}));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../providers/feature-flags-provider', () => ({ useFeatureFlagsResolved: () => true }));
vi.mock('../LogbookArrivalView', () => ({
  LogbookArrivalView: (props: ViewProps) => {
    mocks.view = props;
    return null;
  },
}));

import { LogbookArrivalScreen } from '../LogbookArrivalScreen';

const closedEvents = () =>
  mocks.track.mock.calls.filter(([name]) => name === 'Logbook Replay Closed').map(([, props]) => props);

describe('LogbookArrivalScreen analytics', () => {
  beforeEach(() => {
    mocks.params = { board: 'kilter', source: 'push' };
    mocks.flagOn = true;
    mocks.arrival = { seenAt: null };
    mocks.pageCount = 3;
    mocks.track.mockReset();
    mocks.view = null;
  });

  it('reports a replay watched to Done, once, with what opened it', () => {
    const { unmount } = render(<LogbookArrivalScreen />);
    act(() => mocks.view?.onNext());
    act(() => mocks.view?.onNext());
    expect(mocks.view?.pageIndex).toBe(2);
    act(() => mocks.view?.onNext());
    expect(closedEvents()).toEqual([]);
    unmount();
    expect(closedEvents()).toEqual([
      { boardType: 'kilter', source: 'push', pageCount: 3, pagesSeen: 3, finished: true },
    ]);
  });

  it('reports a close from the first page as not finished', () => {
    mocks.params = { board: 'tension', source: 'home_card' };
    const { unmount } = render(<LogbookArrivalScreen />);
    act(() => mocks.view?.onClose());
    unmount();
    expect(closedEvents()).toEqual([
      { boardType: 'tension', source: 'home_card', pageCount: 3, pagesSeen: 1, finished: false },
    ]);
  });

  it('sends nothing with the flag off', () => {
    mocks.flagOn = false;
    const { unmount } = render(<LogbookArrivalScreen />);
    unmount();
    expect(mocks.track).not.toHaveBeenCalled();
  });
});
