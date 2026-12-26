// @vitest-environment jsdom
// Which body the Logbook card shows. One thing here has bitten before and is
// pinned hard: the untried card on a climb the climber HAS logged.
// `useLogbook().isLoading` is board-wide (false once any climb's ticks are
// cached) and goes false while an offline fetch sits paused, so the card gates on
// this climb's entry in `fetchedUuids` instead. What the card says about a log it
// holds is in logbook-section-newest-log.test.tsx.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, renderHook, fireEvent } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { LogbookEntry } from '@boardsesh/board-react';

// react-native isn't satisfiable under jsdom; stub the surface the card touches.
vi.mock('../logbook/OwnLogVideos', () => import('../../../../test/log-videos-stub'));
vi.mock('react-native', () => ({
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
  ActivityIndicator: () => createElement('i', { 'data-testid': 'spinner' }),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  Platform: { OS: 'ios' },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
}));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../Icon', () => ({ Icon: () => createElement('i', null) }));
vi.mock('../../Avatar', () => ({
  Avatar: ({ name }: { name?: string | null }) => createElement('b', { 'data-avatar': name ?? '' }),
}));
vi.mock('../../CardActionRow', () => ({
  CardActionRow: ({ leading, primary }: { leading?: ReactNode; primary: { title: string; onPress: () => void } }) =>
    createElement(
      'div',
      null,
      leading,
      createElement('button', { type: 'button', onClick: primary.onPress }, primary.title),
    ),
}));
vi.mock('../../../lib/graphql/hooks', () => ({
  useProfile: () => ({ data: { displayName: 'Robin Kay', avatarUrl: null } }),
}));
vi.mock('../../../lib/offline-nudges/use-viewport-exposure', () => ({
  useViewportExposure: () => ({ viewRef: { current: null }, onLayout: () => {} }),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, onPress, testID }: { children?: ReactNode; onPress?: () => void; testID?: string }) =>
    createElement('button', { type: 'button', onClick: onPress, 'data-testid': testID }, children),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    // `key` alone, or `key(name=value,...)` so every interpolated segment,
    // including nested pre-translated ones, is assertable.
    t: (key: string, opts?: Record<string, unknown>) =>
      opts
        ? `${key}(${Object.entries(opts)
            .map(([name, value]) => `${name}=${String(value)}`)
            .join(',')})`
        : key,
  }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    colorScheme: 'light',
    brandColors: { primary: '#primary', primaryFill: '#primaryFill' },
    systemColors: {
      label: '#label',
      secondaryLabel: '#secondary',
      separator: '#separator',
      elevatedSurface: '#raised',
      fill: '#fill',
      accent: '#accent',
    },
  }),
}));

const logbookState = vi.hoisted(() => ({
  logbook: [] as unknown[],
  fetchedUuids: new Set<string>() as ReadonlySet<string>,
  error: null as Error | null,
  refetch: vi.fn(),
  // Deliberately misleading: the card must never read this board-wide flag.
  isLoading: false,
}));
vi.mock('@boardsesh/board-react', () => ({ useLogbook: () => logbookState }));

// The ticks synced to the phone. `undefined` is "nothing to serve": the owner
// gate declined, the read is off, or it has not resolved.
const localTicks = vi.hoisted(() => ({
  entries: undefined as unknown[] | undefined,
  enabledCalls: [] as boolean[],
}));
vi.mock('../../../hooks/use-local-climb-ticks', () => ({
  useLocalClimbTicks: (_boardName: string, _climbUuid: string, enabled: boolean) => {
    localTicks.enabledCalls.push(enabled);
    return localTicks.entries;
  },
}));

const pending = vi.hoisted(() => ({ count: 0 }));
vi.mock('../../../hooks/use-local-ticks', () => ({ useLocalPendingTicks: () => ({ data: pending.count }) }));

const connectivity = vi.hoisted(() => ({ effectiveOffline: false }));
vi.mock('../../../lib/connectivity/use-connectivity', () => ({
  useConnectivityField: (select: (snapshot: { effectiveOffline: boolean }) => unknown) => select(connectivity),
}));

// Noon UTC on 22 June 2026: "today" for every fixture below, in any timezone
// within twelve hours of UTC.
vi.mock('../../../lib/clock', () => ({ nowMs: () => Date.parse('2026-06-22T12:00:00Z') }));

vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));

import { LogbookSection } from '../LogbookSection';
import { useClimbLedger } from '../logbook/use-climb-ledger';

function makeEntry(overrides: Partial<LogbookEntry>): LogbookEntry {
  return {
    uuid: 'tick-1',
    climb_uuid: 'climb-1',
    angle: 40,
    is_mirror: false,
    tries: 1,
    quality: null,
    difficulty: null,
    comment: '',
    climbed_at: '2026-06-01T12:00:00',
    is_ascent: true,
    status: 'send',
    upvotes: 0,
    downvotes: 0,
    commentCount: 0,
    ...overrides,
  };
}

type RenderOptions = {
  angle?: number;
  userAscents?: number | null;
  userAttempts?: number | null;
  onOpenFullLogbook?: () => void;
};

function renderSection(options: RenderOptions = {}) {
  return render(
    createElement(LogbookSection, {
      climbUuid: 'climb-1',
      climbName: 'Slow Burn',
      boardName: 'kilter',
      layoutId: 1,
      angle: options.angle ?? 40,
      userAscents: options.userAscents ?? 0,
      userAttempts: options.userAttempts ?? 0,
      onOpenFullLogbook: options.onOpenFullLogbook,
    }),
  );
}

/** The row to the full logbook before the climb's own fetch lands. */
const SEE_ALL_BEFORE_FETCH = 'mobile.logbook.seeFullLogbookPlain';

beforeEach(() => {
  logbookState.logbook = [];
  logbookState.fetchedUuids = new Set(['climb-1']);
  logbookState.error = null;
  logbookState.refetch = vi.fn();
  logbookState.isLoading = false;
  pending.count = 0;
  connectivity.effectiveOffline = false;
  localTicks.entries = undefined;
  localTicks.enabledCalls = [];
});

describe('LogbookSection: the phone’s own rows while the fetch is in flight', () => {
  it('shows the synced rows in place of the spinner', () => {
    logbookState.fetchedUuids = new Set();
    localTicks.entries = [
      makeEntry({ uuid: 'local-1' }),
      makeEntry({ uuid: 'local-2', climbed_at: '2026-06-02T12:00:00' }),
    ];
    const { container, queryByTestId } = renderSection({ onOpenFullLogbook: vi.fn() });

    expect(localTicks.enabledCalls.at(-1)).toBe(true);
    expect(queryByTestId('spinner')).toBeNull();
    expect(container.textContent).toContain('mobile.logbook.entrySentIn');
    // Not the whole history yet, so the row to the rest names no number.
    expect(container.textContent).toContain(SEE_ALL_BEFORE_FETCH);
    expect(container.textContent).not.toContain('mobile.logbook.seeAllLogs');
  });

  it('keeps the spinner when the phone may not serve its rows', () => {
    // The owner gate declined (another account's rows, or an unfinished sync).
    logbookState.fetchedUuids = new Set();
    localTicks.entries = undefined;
    const { container, queryByTestId } = renderSection({ userAscents: 2 });

    expect(queryByTestId('spinner')).not.toBeNull();
    expect(container.textContent).toBe('');
  });

  it('keeps the spinner when the phone has no rows for the climb: only the server can say untried', () => {
    logbookState.fetchedUuids = new Set();
    localTicks.entries = [];
    const { container, queryByTestId } = renderSection();

    expect(queryByTestId('spinner')).not.toBeNull();
    expect(container.textContent).not.toContain('mobile.logbook.untriedTitle');
  });

  it('counts a tick saved from the drawer once, though the phone holds it too', () => {
    logbookState.fetchedUuids = new Set();
    logbookState.logbook = [makeEntry({ uuid: 'saved-now', climbed_at: '2026-06-22T11:00:00' })];
    localTicks.entries = [makeEntry({ uuid: 'saved-now', climbed_at: '2026-06-22T11:00:00' })];
    const { result } = renderHook(() => useClimbLedger('kilter', 'climb-1', 40));

    expect(result.current.ledger.angles.flatMap(({ days }) => days.flatMap(({ entries }) => entries))).toHaveLength(1);
  });

  it('replaces them with the server’s rows once the fetch lands', () => {
    logbookState.fetchedUuids = new Set();
    localTicks.entries = [
      makeEntry({ uuid: 'local-twin-a' }),
      makeEntry({ uuid: 'local-only', status: 'flash', climbed_at: '2026-06-02T12:00:00' }),
    ];
    const view = renderSection();
    expect(view.container.textContent).toContain('mobile.logbook.entryFlash');

    // The server's answer: a different survivor for the same ascent, and no row
    // the phone alone held.
    logbookState.fetchedUuids = new Set(['climb-1']);
    logbookState.logbook = [makeEntry({ uuid: 'server-1', upvotes: 3 })];
    view.rerender(
      createElement(LogbookSection, {
        climbUuid: 'climb-1',
        climbName: 'Slow Burn',
        boardName: 'kilter',
        layoutId: 1,
        angle: 40,
        userAscents: 0,
        userAttempts: 0,
      }),
    );

    expect(localTicks.enabledCalls.at(-1)).toBe(false);
    expect(view.container.textContent).toContain('mobile.logbook.entrySentIn(count=1)');
    expect(view.container.textContent).not.toContain('mobile.logbook.entryFlash');
  });

  it.each([
    ['with no signal', () => (connectivity.effectiveOffline = true)],
    ['after the fetch failed', () => (logbookState.error = new Error('RATE_LIMITED'))],
  ])('does not read them %s: that card says why the history is missing', (_label, arrange) => {
    logbookState.fetchedUuids = new Set();
    // Rows left in the cache by an earlier, in-flight read.
    localTicks.entries = [makeEntry({ uuid: 'local-1' })];
    arrange();
    const { container } = renderSection();

    expect(localTicks.enabledCalls.at(-1)).toBe(false);
    expect(container.textContent).not.toContain('mobile.logbook.entrySentIn');
  });
});

describe('LogbookSection: before this climb’s logs have landed', () => {
  it('shows the spinner, not the untried state, when only ANOTHER climb is cached', () => {
    logbookState.logbook = [makeEntry({ uuid: 'other', climb_uuid: 'climb-2' })];
    logbookState.fetchedUuids = new Set(['climb-2']);
    const { container, queryByTestId } = renderSection();

    expect(queryByTestId('spinner')).not.toBeNull();
    expect(container.textContent).not.toContain('mobile.logbook.untriedTitle');
    expect(container.textContent).not.toContain('mobile.logbook.entrySentIn');
  });

  it('holds the count fallback back until the fetch lands', () => {
    logbookState.fetchedUuids = new Set();
    const { container, queryByTestId } = renderSection({ userAscents: 2 });

    expect(queryByTestId('spinner')).not.toBeNull();
    expect(container.textContent).not.toContain('mobile.logbook.sendCount');
  });
});

describe('LogbookSection: no signal', () => {
  it.each([
    ['a paused fetch (offline, no error)', null],
    ['a fetch that failed while offline', new Error('Network request failed')],
  ])('says earlier logs need signal for %s, never "no tries yet"', (_label, error) => {
    logbookState.fetchedUuids = new Set();
    connectivity.effectiveOffline = true;
    logbookState.error = error;
    const { container, queryByTestId, queryByRole } = renderSection();

    expect(container.textContent).toContain('mobile.logbook.offlineEarlier');
    expect(container.textContent).not.toContain('mobile.logbook.loadFailedRetry');
    expect(container.textContent).not.toContain('mobile.logbook.untriedTitle');
    expect(queryByTestId('spinner')).toBeNull();
    // Nothing to tap: the paused fetch resumes by itself when signal returns.
    expect(queryByRole('button')).toBeNull();
  });

  it('adds the denormalised counts when the climb payload has them', () => {
    logbookState.fetchedUuids = new Set();
    connectivity.effectiveOffline = true;
    const { container } = renderSection({ userAscents: 2, userAttempts: 3 });

    expect(container.textContent).toContain('mobile.logbook.offlineEarlier');
    expect(container.textContent).toContain('mobile.logbook.sendCount(count=2)');
    expect(container.textContent).toContain('mobile.logbook.attemptCount(count=3)');
  });

  it('shows an optimistic tick and still says the rest needs signal', () => {
    logbookState.fetchedUuids = new Set();
    connectivity.effectiveOffline = true;
    logbookState.logbook = [makeEntry({ uuid: 'temp-1', climbed_at: '2026-06-22T11:00:00' })];
    const { container } = renderSection();

    expect(container.textContent).toContain('mobile.logbook.entrySentIn(count=1)');
    expect(container.textContent).toContain('mobile.logbook.offlineEarlier');
  });

  it('drops the line once this climb is fetched, even while offline', () => {
    connectivity.effectiveOffline = true;
    logbookState.logbook = [makeEntry({})];
    const { container } = renderSection();
    expect(container.textContent).not.toContain('mobile.logbook.offlineEarlier');
  });
});

describe('LogbookSection: the fetch failed with signal', () => {
  // A server error, a rate limit or an expired session. The climber is online,
  // so the card must not blame signal, and nothing retries unless they do.
  it('says the logs could not load and retries on tap, never "need signal" or "no tries yet"', () => {
    logbookState.fetchedUuids = new Set();
    logbookState.error = new Error('RATE_LIMITED');
    const { container, queryByTestId, getByRole } = renderSection();

    expect(container.textContent).toContain('mobile.logbook.loadFailedRetry');
    expect(container.textContent).not.toContain('mobile.logbook.offlineEarlier');
    expect(container.textContent).not.toContain('mobile.logbook.untriedTitle');
    expect(queryByTestId('spinner')).toBeNull();

    fireEvent.click(getByRole('button'));
    expect(logbookState.refetch).toHaveBeenCalledTimes(1);
  });

  it('keeps the denormalised counts above the retry line', () => {
    logbookState.fetchedUuids = new Set();
    logbookState.error = new Error('Internal server error');
    const { container } = renderSection({ userAscents: 2 });

    expect(container.textContent).toContain('mobile.logbook.sendCount(count=2)');
    expect(container.textContent).toContain('mobile.logbook.loadFailedRetry');
  });

  it('offers the retry under an optimistic tick too', () => {
    logbookState.fetchedUuids = new Set();
    logbookState.error = new Error('Internal server error');
    logbookState.logbook = [makeEntry({ uuid: 'temp-1', climbed_at: '2026-06-22T11:00:00' })];
    const { container } = renderSection();

    expect(container.textContent).toContain('mobile.logbook.entrySentIn(count=1)');
    expect(container.textContent).toContain('mobile.logbook.loadFailedRetry');
  });
});

describe('LogbookSection: fetched with no logs', () => {
  it('shows the untried words alone, and no button where there is no log sheet to open', () => {
    const { container, queryByRole } = renderSection();

    expect(container.textContent).toBe('mobile.logbook.untriedTitlemobile.logbook.untriedBody');
    expect(queryByRole('button')).toBeNull();
  });

  it('shows the count summary when the climb payload has counts', () => {
    const { container } = renderSection({ userAscents: 2 });
    const text = container.textContent ?? '';

    expect(text).toContain('mobile.logbook.sendCount(count=2)');
    expect(text).not.toContain('mobile.logbook.untriedTitle');
  });
});

describe('LogbookSection: pending row', () => {
  const branches: Array<[string, () => RenderOptions]> = [
    ['the newest log', () => ((logbookState.logbook = [makeEntry({})]), {})],
    ['the spinner', () => ((logbookState.fetchedUuids = new Set()), {})],
    ['the offline line', () => ((logbookState.fetchedUuids = new Set()), (connectivity.effectiveOffline = true), {})],
    ['the count summary', () => ({ userAscents: 2 })],
  ];

  it.each(branches)('leads %s and carries only the pending-sync line', (_label, arrange) => {
    pending.count = 1;
    const { container } = renderSection(arrange());
    const card = container.firstElementChild;

    expect(card?.firstElementChild?.textContent).toBe('mobile.logbook.pendingSync(count=1)');
    expect((container.textContent ?? '').match(/pendingSync/g)).toHaveLength(1);
  });

  // The climber did have a go: it is on the phone, waiting.
  it('stands in for the untried card', () => {
    pending.count = 1;
    const { container } = renderSection();
    expect(container.textContent).toBe('mobile.logbook.pendingSync(count=1)');
  });

  it('is absent when nothing is queued', () => {
    logbookState.logbook = [makeEntry({})];
    const { container } = renderSection();
    expect(container.textContent).not.toContain('mobile.logbook.pendingSync');
  });
});
