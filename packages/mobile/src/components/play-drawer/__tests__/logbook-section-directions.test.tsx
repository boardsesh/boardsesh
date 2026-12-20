// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { BoardName } from '@boardsesh/shared-schema';
import type { LogbookEntry } from '@boardsesh/board-react';

// react-native isn't satisfiable under jsdom; stub the surface the card touches.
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
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => createElement('i', { 'data-icon': name }) }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, onPress }: { children?: ReactNode; onPress?: () => void }) =>
    createElement('button', { type: 'button', onClick: onPress }, children),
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
vi.mock('../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({
    formatGradeByDifficultyId: (id: number | null | undefined) => (id == null ? null : `V${id}`),
  }),
}));

// Capture stub: records each row's props so passthrough is assertable without
// rendering the real row.
const rows = vi.hoisted(() => ({ props: [] as Array<Record<string, unknown>> }));
vi.mock('../LogbookEntryRow', () => ({
  LogbookEntryRow: (props: Record<string, unknown>) => {
    rows.props.push(props);
    return createElement('div', { 'data-testid': 'entry-row' });
  },
}));

const logbookState = vi.hoisted(() => ({
  logbook: [] as unknown[],
  fetchedUuids: new Set<string>() as ReadonlySet<string>,
  error: null as Error | null,
  // Deliberately misleading: the card must never read this board-wide flag.
  isLoading: false,
}));
vi.mock('@boardsesh/board-react', () => ({ useLogbook: () => logbookState }));
vi.mock('../../../hooks/use-local-climb-ticks', () => ({ useLocalClimbTicks: () => undefined }));

const pending = vi.hoisted(() => ({ count: 0 }));
vi.mock('../../../hooks/use-local-ticks', () => ({ useLocalPendingTicks: () => ({ data: pending.count }) }));

const connectivity = vi.hoisted(() => ({ effectiveOffline: false }));
vi.mock('../../../lib/connectivity/use-connectivity', () => ({
  useConnectivityField: (select: (snapshot: { effectiveOffline: boolean }) => unknown) => select(connectivity),
}));

// Noon UTC on 22 June 2026: "today" for every fixture below, in any timezone
// within twelve hours of UTC.
vi.mock('../../../lib/clock', () => ({ nowMs: () => Date.parse('2026-06-22T12:00:00Z') }));

// Every case here is about a member's own entries, so the session is signed in.
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));

import { LogbookSection } from '../LogbookSection';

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
    climbed_at: '2026-06-21T12:00:00',
    is_ascent: true,
    status: 'send',
    upvotes: 0,
    downvotes: 0,
    commentCount: 0,
    ...overrides,
  };
}

function renderSection(options: { boardName?: BoardName; layoutId?: number; isMirrored?: boolean } = {}) {
  return render(
    createElement(LogbookSection, {
      climbUuid: 'climb-1',
      boardName: options.boardName ?? 'tension',
      layoutId: options.layoutId ?? 1,
      angle: 40,
      isMirrored: options.isMirrored ?? false,
      userAscents: null,
      userAttempts: null,
    }),
  );
}

// The headline is the one header in the card; its glyph says whether the shown direction is sent.
function headline(container: HTMLElement) {
  const text = container.textContent ?? '';
  const glyph = container.querySelector('[data-icon="check.small"], [data-icon="minus"]')?.getAttribute('data-icon');
  return { text, glyph };
}

const sentAt = (key: 'verdictSend' | 'verdictFlash') =>
  `mobile.logbook.${key}(angle=40,when=mobile.logbook.whenYesterday)`;
const withOther = (lead: string, tail: string) => `mobile.logbook.verdictWithOther(lead=${lead},tail=${tail})`;

beforeEach(() => {
  rows.props = [];
  logbookState.logbook = [];
  logbookState.fetchedUuids = new Set(['climb-1']);
  logbookState.error = null;
  pending.count = 0;
  connectivity.effectiveOffline = false;
});

describe('LogbookSection: the verdict names both directions on a board that mirrors', () => {
  it('leads with the original sent and says the mirror is not', () => {
    logbookState.logbook = [makeEntry({})];
    const { text, glyph } = headline(renderSection().container);
    expect(text).toContain(withOther(sentAt('verdictSend'), 'mobile.logbook.otherMirrorNotSent'));
    expect(glyph).toBe('check.small');
  });

  it('flips with the toggle: the mirror leads, not sent, the original sent', () => {
    logbookState.logbook = [makeEntry({})];
    const { text, glyph } = headline(renderSection({ isMirrored: true }).container);
    expect(text).toContain(
      withOther(
        'mobile.logbook.shownMirrorNotSent',
        'mobile.logbook.otherOriginalSent(angle=40,when=mobile.logbook.whenYesterday)',
      ),
    );
    // The headline's sent glyph follows the direction on the board.
    expect(glyph).toBe('minus');
  });

  it('says a shown mirror flash like a send', () => {
    logbookState.logbook = [makeEntry({ is_mirror: true, status: 'flash' })];
    const { text, glyph } = headline(renderSection({ isMirrored: true }).container);
    expect(text).toContain(withOther(sentAt('verdictFlash'), 'mobile.logbook.otherOriginalNotSent'));
    expect(glyph).toBe('check.small');
  });

  it('names an original flash when the mirror is shown and unsent', () => {
    logbookState.logbook = [makeEntry({ status: 'flash' })];
    const { text } = headline(renderSection({ isMirrored: true }).container);
    expect(text).toContain(
      withOther(
        'mobile.logbook.shownMirrorNotSent',
        'mobile.logbook.otherOriginalFlashed(angle=40,when=mobile.logbook.whenYesterday)',
      ),
    );
  });

  it('says both ways once both directions are sent', () => {
    logbookState.logbook = [makeEntry({ uuid: 'a' }), makeEntry({ uuid: 'b', is_mirror: true })];
    const { text, glyph } = headline(renderSection().container);
    expect(text).toContain('mobile.logbook.verdictBothWays(angle=40)');
    expect(glyph).toBe('check.small');
  });

  it('keeps the plain no-send line when neither direction is sent', () => {
    logbookState.logbook = [makeEntry({ status: 'attempt', is_ascent: false, is_mirror: true })];
    const { text } = headline(renderSection().container);
    expect(text).toContain('mobile.logbook.verdictAttempt(angle=40,when=mobile.logbook.whenYesterday)');
    expect(text).not.toContain('verdictWithOther');
  });
});

describe('LogbookSection: a board that cannot mirror', () => {
  it.each([
    { boardName: 'kilter' as const, layoutId: 1 },
    { boardName: 'tension' as const, layoutId: 11 },
  ])('keeps the one-direction verdict on $boardName layout $layoutId', ({ boardName, layoutId }) => {
    logbookState.logbook = [makeEntry({ is_mirror: true })];
    const { text } = headline(renderSection({ boardName, layoutId, isMirrored: true }).container);
    expect(text).toContain(sentAt('verdictSend'));
    expect(text).not.toContain('verdictWithOther');
    expect(text).not.toContain('verdictBothWays');
  });
});
