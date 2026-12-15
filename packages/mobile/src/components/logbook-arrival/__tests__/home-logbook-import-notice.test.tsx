// @vitest-environment jsdom
// The logbook import's decision as one of Home's notices: hidden and asking nothing while the
// feature is off, signed out or switched off; waiting while the import list or a landed brand's
// arrival is first read (so the notices under it do not draw and then make way); hidden once a
// read pauses offline or fails.
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const NOW = Date.parse('2026-12-13T12:00:00Z');

const fake = vi.hoisted(() => ({
  flagOn: true,
  authenticated: true,
  rows: [] as unknown[],
  importsLoading: false,
  arrivals: new Map<string, unknown>(),
  arrivalsLoading: false,
  importsAsked: [] as boolean[],
  arrivalsAsked: [] as Array<{ boardTypes: readonly string[]; enabled: boolean }>,
}));

vi.mock('../../../lib/clock', () => ({ nowMs: () => NOW }));
vi.mock('../../../lib/logbook-import/logbook-import-flag', () => ({
  useLogbookImportOnboardingEnabled: () => fake.flagOn,
}));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: fake.authenticated }) }));
vi.mock('../../../lib/logbook-import/use-logbook-imports', () => ({
  useLogbookImports: ({ enabled }: { enabled: boolean }) => {
    fake.importsAsked.push(enabled);
    return {
      rows: enabled ? fake.rows : [],
      dataUpdatedAt: 1,
      isLoading: enabled && fake.importsLoading,
    };
  },
  useLogbookArrivals: (boardTypes: readonly string[], { enabled }: { enabled: boolean }) => {
    fake.arrivalsAsked.push({ boardTypes, enabled });
    return { arrivals: fake.arrivals, loading: enabled && fake.arrivalsLoading };
  },
}));
// The card's drawing is not under test here.
vi.mock('../HomeLogbookImportCardView', () => ({ HomeLogbookImportCardView: () => null }));
vi.mock('../../../hooks/use-reduce-motion', () => ({ useReduceMotion: () => false }));
vi.mock('../../../lib/playlists/board-details-for-playlist', () => ({ getBoardConfigForPlaylist: () => null }));
vi.mock('../../../lib/routing/scoped-navigation', () => ({ useScopedRouter: () => ({ push: vi.fn() }) }));

import { setSetting } from '../../../settings';
import { useHomeLogbookImportNotice } from '../HomeLogbookImportCard';

const COPYING_ROW = {
  boardType: 'kilter',
  state: 'COPYING',
  startedAt: '2026-12-13T11:50:00Z',
  finishedAt: null,
  ticksAdded: 0,
  arrivalSeenAt: null,
};
const LANDED_ROW = {
  boardType: 'tension',
  state: 'DONE',
  startedAt: '2026-12-12T10:00:00Z',
  finishedAt: '2026-12-12T10:05:00Z',
  ticksAdded: 40,
  arrivalSeenAt: null,
};
const ARRIVAL = { seenAt: null, sendCount: 31, tickCount: 40 };

function decision() {
  return renderHook(() => useHomeLogbookImportNotice()).result.current;
}

beforeEach(() => {
  Object.assign(fake, {
    flagOn: true,
    authenticated: true,
    rows: [],
    importsLoading: false,
    arrivals: new Map(),
    arrivalsLoading: false,
    importsAsked: [],
    arrivalsAsked: [],
  });
  setSetting('homeLogbookImportCardShown', true);
});

describe('useHomeLogbookImportNotice', () => {
  it.each<[string, () => void]>([
    ['with the flag off', () => void (fake.flagOn = false)],
    ['signed out', () => void (fake.authenticated = false)],
    ['switched off in Customize Home', () => setSetting('homeLogbookImportCardShown', false)],
  ])('is hidden and asks nothing %s', (_case, arrange) => {
    arrange();
    expect(decision().status).toBe('hidden');
    expect(fake.importsAsked.every((asked) => !asked)).toBe(true);
    expect(fake.arrivalsAsked.every(({ enabled }) => !enabled)).toBe(true);
  });

  it('waits while the import list is first read', () => {
    fake.importsLoading = true;
    expect(decision().status).toBe('waiting');
  });

  it('shows the copying card while a copy runs', () => {
    fake.rows = [COPYING_ROW];
    expect(decision()).toMatchObject({ status: 'show', notice: { kind: 'copying', boardType: 'kilter' } });
  });

  it("waits while a landed brand's arrival is first read, then shows it", () => {
    fake.rows = [LANDED_ROW];
    fake.arrivalsLoading = true;
    expect(decision().status).toBe('waiting');
    expect(fake.arrivalsAsked.at(-1)).toEqual({ boardTypes: ['tension'], enabled: true });

    fake.arrivalsLoading = false;
    fake.arrivals = new Map([['tension', ARRIVAL]]);
    expect(decision()).toMatchObject({ status: 'show', notice: { kind: 'done', boardType: 'tension' } });
  });

  it('is hidden with nothing to say, or once an arrival read pauses offline or fails', () => {
    expect(decision().status).toBe('hidden');
    fake.rows = [LANDED_ROW];
    expect(decision().status).toBe('hidden');
  });
});
