// @vitest-environment jsdom
// What the Logbook card says about the log it leads with, and what it asks: one
// log however many there are (an uncapped `.map()` in the play drawer's ScrollView
// is what docs/mobile/react-native-performance.md section 2 rules out), its note
// or the gap where one would go, and Log a try on a climb with none.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { LogbookEntry } from '@boardsesh/board-react';
import type { CardAction } from '../../CardActionRow';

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
  Text: ({ children, numberOfLines }: { children?: ReactNode; numberOfLines?: number }) =>
    createElement('span', { 'data-lines': numberOfLines }, children),
}));
vi.mock('../../Icon', () => ({ Icon: () => createElement('i', null) }));
vi.mock('../../Avatar', () => ({
  Avatar: ({ name }: { name?: string | null }) => createElement('b', { 'data-avatar': name ?? '' }),
}));
const cardAction = vi.hoisted(() => ({ primary: null as CardAction | null }));
vi.mock('../../CardActionRow', () => ({
  CardActionRow: ({ leading, primary }: { leading?: ReactNode; primary: CardAction }) => {
    cardAction.primary = primary;
    return createElement(
      'div',
      null,
      leading,
      createElement('button', { type: 'button', onClick: primary.onPress }, primary.title),
    );
  },
}));
vi.mock('../../../lib/graphql/hooks', () => ({
  useProfile: () => ({ data: { id: 'me', displayName: 'Robin Kay', avatarUrl: null } }),
}));
type SurfaceProps = { children?: ReactNode; onPress?: () => void; testID?: string; accessibilityLabel?: string };

// Records what the card asks to be measured; a test calls `onExposed` itself.
const exposure = vi.hoisted(() => ({ enabled: false, onExposed: () => {} }));
vi.mock('../../../lib/offline-nudges/use-viewport-exposure', () => ({
  useViewportExposure: (enabled: boolean, onExposed: () => void) => {
    exposure.enabled = enabled;
    exposure.onExposed = onExposed;
    return { viewRef: { current: null }, onLayout: () => {} };
  },
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, onPress, testID, accessibilityLabel }: SurfaceProps) =>
    createElement(
      'button',
      { type: 'button', onClick: onPress, 'data-testid': testID, 'aria-label': accessibilityLabel },
      children,
    ),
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
  fetchedUuids: new Set(['climb-1']) as ReadonlySet<string>,
  error: null,
  refetch: () => {},
}));
vi.mock('@boardsesh/board-react', () => ({ useLogbook: () => logbookState }));

vi.mock('../../../hooks/use-local-climb-ticks', () => ({ useLocalClimbTicks: () => undefined }));
vi.mock('../../../hooks/use-local-ticks', () => ({ useLocalPendingTicks: () => ({ data: 0 }) }));

vi.mock('../../../lib/connectivity/use-connectivity', () => ({ useConnectivityField: () => false }));

// Noon UTC on 22 June 2026: "today" for every fixture below, in any timezone
// within twelve hours of UTC.
vi.mock('../../../lib/clock', () => ({ nowMs: () => Date.parse('2026-06-22T12:00:00Z') }));

vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));

import { LogbookSection } from '../LogbookSection';
import type { LogbookCardActions } from '../logbook/use-logbook-note-sheet';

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
  onOpenFullLogbook?: () => void;
  cardActions?: LogbookCardActions;
};

function renderSection(options: RenderOptions = {}) {
  return render(
    createElement(LogbookSection, {
      climbUuid: 'climb-1',
      climbName: 'Slow Burn',
      boardName: 'kilter',
      layoutId: 1,
      angle: 40,
      userAscents: 0,
      userAttempts: 0,
      ...options,
    }),
  );
}

function makeCardActions() {
  return { onWriteNote: vi.fn(), onNotePromptSeen: vi.fn(), onLogTry: vi.fn() } satisfies LogbookCardActions;
}

beforeEach(() => {
  logbookState.logbook = [];
  exposure.enabled = false;
});

describe('LogbookSection: the newest log', () => {
  it('shows one log however many there are, with a row to the rest', () => {
    logbookState.logbook = [
      makeEntry({ uuid: 'older', status: 'attempt', is_ascent: false, tries: 5, climbed_at: '2026-06-01T12:00:00' }),
      makeEntry({ uuid: 'newest', tries: 3, climbed_at: '2026-06-21T12:00:00' }),
      makeEntry({ uuid: 'oldest', status: 'attempt', is_ascent: false, tries: 9, climbed_at: '2026-05-01T12:00:00' }),
    ];
    const onOpenFullLogbook = vi.fn();
    const { container, getByTestId } = renderSection({ onOpenFullLogbook });

    expect(container.textContent).toContain('mobile.logbook.entrySentIn(count=3)');
    expect(container.textContent).toContain('40° · mobile.logbook.dayYesterday');
    expect(container.textContent).not.toContain('mobile.logbook.entryNoSend');
    expect(getByTestId('logbook-see-all').textContent).toBe('mobile.logbook.seeAllLogs(count=3)');
    fireEvent.click(getByTestId('logbook-see-all'));
    expect(onOpenFullLogbook).toHaveBeenCalledTimes(1);
  });

  // The sheet is the only place that shows a log's own grade, stars, time and direction.
  it('offers the full sheet for a single log too, in words for one', () => {
    logbookState.logbook = [makeEntry({})];
    const onOpenFullLogbook = vi.fn();
    const { getByTestId } = renderSection({ onOpenFullLogbook });
    expect(getByTestId('logbook-see-all').textContent).toBe('mobile.logbook.seeYourLog');
    fireEvent.click(getByTestId('logbook-see-all'));
    expect(onOpenFullLogbook).toHaveBeenCalledTimes(1);
  });

  it('takes the newest log across angles, not the board angle’s own', () => {
    logbookState.logbook = [
      makeEntry({ uuid: 'here', climbed_at: '2026-06-01T12:00:00' }),
      makeEntry({
        uuid: 'steeper',
        angle: 50,
        status: 'attempt',
        is_ascent: false,
        tries: 4,
        climbed_at: '2026-06-22T09:00:00',
      }),
    ];
    const { container } = renderSection();
    // Counted only: "no send" would deny the line under it.
    expect(container.textContent).toContain('mobile.logbook.tries(count=4)');
    expect(container.textContent).not.toContain('mobile.logbook.entryNoSend');
    expect(container.textContent).toContain('50° · mobile.logbook.dayToday');
    // The earlier send is not lost behind the try.
    expect(container.textContent).toContain('mobile.logbook.verdictSend(angle=40,when=');
  });

  it('finds the earlier send at another angle too', () => {
    logbookState.logbook = [
      makeEntry({ uuid: 'steeper', angle: 50, climbed_at: '2026-06-01T12:00:00' }),
      makeEntry({ uuid: 'here', status: 'attempt', is_ascent: false, climbed_at: '2026-06-22T09:00:00' }),
    ];
    const { container } = renderSection();
    expect(container.textContent).toContain('mobile.logbook.verdictSend(angle=50,when=');
  });

  it('adds no line when the newest log is the send', () => {
    logbookState.logbook = [
      makeEntry({ uuid: 'try', status: 'attempt', is_ascent: false, climbed_at: '2026-06-01T12:00:00' }),
      makeEntry({ uuid: 'send', climbed_at: '2026-06-22T09:00:00' }),
    ];
    const { container } = renderSection();
    expect(container.textContent).not.toContain('mobile.logbook.verdict');
  });

  // #3569: server rows are UTC with no zone, a fresh local one carries a `Z`.
  it('orders a zoneless server row and a zoned local one on the same clock', () => {
    logbookState.logbook = [
      makeEntry({ uuid: 'server', tries: 7, climbed_at: '2026-06-22 10:30:00' }),
      makeEntry({ uuid: 'local', tries: 2, climbed_at: '2026-06-22T10:00:00.000Z' }),
    ];
    const { container } = renderSection();
    expect(container.textContent).toContain('mobile.logbook.entrySentIn(count=7)');
  });
});

describe('LogbookSection: likes and replies on the newest log', () => {
  it('says how many there are and opens the thread on that log', () => {
    logbookState.logbook = [makeEntry({ comment: 'Left heel.', upvotes: 3, commentCount: 1 })];
    const cardActions = { ...makeCardActions(), onOpenThread: vi.fn() };
    const { getByTestId } = renderSection({ cardActions });

    const social = getByTestId('logbook-social');
    expect(social.textContent).toBe('mobile.climberLogs.likeCount(count=3) · mobile.climberLogs.replyCount(count=1)');
    fireEvent.click(social);
    expect(cardActions.onOpenThread).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ uuid: 'tick-1', userId: 'me', comment: 'Left heel.', upvotes: 3, commentCount: 1 }),
      'climb-1',
    );
  });

  it('mentions only what there is', () => {
    logbookState.logbook = [makeEntry({ commentCount: 2 })];
    const { getByTestId } = renderSection({ cardActions: { ...makeCardActions(), onOpenThread: vi.fn() } });
    expect(getByTestId('logbook-social').textContent).toBe('mobile.climberLogs.replyCount(count=2)');
  });

  it.each([
    ['nobody has liked it or replied', {}, true],
    ['there is no thread to open here', { upvotes: 3 }, false],
  ])('says nothing when %s', (_label, counts, opensThreads) => {
    logbookState.logbook = [makeEntry(counts)];
    const cardActions = opensThreads ? { ...makeCardActions(), onOpenThread: vi.fn() } : makeCardActions();
    expect(renderSection({ cardActions }).queryByTestId('logbook-social')).toBeNull();
  });
});

describe('LogbookSection: the note', () => {
  it.each([
    ['send', 'mobile.logbook.note.questionSend'],
    ['flash', 'mobile.logbook.note.questionFlash'],
    ['attempt', 'mobile.logbook.note.questionAttempt'],
  ] as const)(
    'asks its own question about a %s with no note, and opens the composer on that log',
    (status, question) => {
      const entry = makeEntry({ status, is_ascent: status !== 'attempt' });
      logbookState.logbook = [entry];
      const cardActions = makeCardActions();
      const { getByTestId } = renderSection({ cardActions });

      expect(getByTestId('logbook-note-gap').textContent).toBe(question);
      fireEvent.click(getByTestId('logbook-note-gap'));
      expect(cardActions.onWriteNote).toHaveBeenCalledWith(entry);
    },
  );

  it('shows the note in place of the gap, tappable to edit', () => {
    const entry = makeEntry({ comment: 'Left heel, then go.' });
    logbookState.logbook = [entry];
    const cardActions = makeCardActions();
    const { getByTestId, queryByTestId } = renderSection({ cardActions });

    expect(queryByTestId('logbook-note-gap')).toBeNull();
    expect(getByTestId('logbook-note').textContent).toContain('Left heel, then go.');
    fireEvent.click(getByTestId('logbook-note'));
    expect(cardActions.onWriteNote).toHaveBeenCalledWith(entry);
  });

  it('cuts a long note at three lines and keeps all of it for a screen reader', () => {
    const comment = 'Left heel, then go. '.repeat(20).trim();
    logbookState.logbook = [makeEntry({ comment })];
    const { getByTestId } = renderSection({ cardActions: makeCardActions() });

    const note = getByTestId('logbook-note');
    expect(note.querySelector('span')?.getAttribute('data-lines')).toBe('3');
    expect(note.getAttribute('aria-label')).toBe(comment);
  });

  // The server has not named this row yet, so there is nothing to edit.
  it('draws no gap on a log that is still saving, and asks once it has its uuid', () => {
    logbookState.logbook = [makeEntry({ uuid: 'temp-1' })];
    const cardActions = makeCardActions();
    const { queryByTestId, unmount } = renderSection({ cardActions });
    expect(queryByTestId('logbook-note-gap')).toBeNull();
    expect(exposure.enabled).toBe(false);
    unmount();

    logbookState.logbook = [makeEntry({ uuid: 'saved-1' })];
    expect(renderSection({ cardActions }).queryByTestId('logbook-note-gap')).not.toBeNull();
  });

  it('reports the prompt only when the gap is really on screen, never on mount', () => {
    const entry = makeEntry({});
    logbookState.logbook = [entry];
    const cardActions = makeCardActions();
    renderSection({ cardActions });

    expect(exposure.enabled).toBe(true);
    expect(cardActions.onNotePromptSeen).not.toHaveBeenCalled();
    exposure.onExposed();
    expect(cardActions.onNotePromptSeen).toHaveBeenCalledWith(entry);
  });

  it('asks nothing where there is no composer to open', () => {
    logbookState.logbook = [makeEntry({})];
    expect(renderSection().queryByTestId('logbook-note-gap')).toBeNull();
  });
});

describe('LogbookSection: untried', () => {
  it('offers to log a try, through the player’s own log sheet', () => {
    const cardActions = makeCardActions();
    const { getByText } = renderSection({ cardActions });
    // The solid neutral capsule at full size: the glass one is a hairline on this card.
    expect(cardAction.primary).toMatchObject({ variant: 'tonal', over: 'glass' });
    expect(cardAction.primary?.size).toBeUndefined();
    fireEvent.click(getByText('mobile.logbook.logTry'));
    expect(cardActions.onLogTry).toHaveBeenCalledTimes(1);
  });
});
