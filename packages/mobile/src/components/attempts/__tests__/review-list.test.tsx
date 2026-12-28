// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Fragment, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReviewMatch } from '../../../lib/attempts/match-clips';
import type { ReviewClip } from '../../../lib/attempts/review';
import { groupReadings, readClips } from '../../../lib/attempts/review-groups';
import type { OutcomeSuggestion } from '../../../lib/attempts/suggest-outcome';
import type { AttemptProject } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';
import type { ImportJob } from '../../../lib/attempts/import-job-state';
import type { Ending, EndingScan } from '../../../lib/attempts/use-ending-scan';
import { ReviewList } from '../ReviewList';
import { untouchedScan } from '../ReviewEndings';

type Container = { children: ReactNode };
type List = {
  data: unknown[];
  renderItem: (row: { item: unknown }) => ReactNode;
  keyExtractor: (item: unknown) => string;
  ListHeaderComponent: ReactNode;
  ListFooterComponent?: ReactNode;
};
type Pressable = Container & {
  accessibilityValue?: { text: string };
  accessibilityLabel: string;
  onPress: () => void;
  disabled: boolean;
  testID: string;
};

const { drawn } = vi.hoisted(() => ({ drawn: vi.fn() }));
vi.mock('react-native', () => ({
  // The room for longer words is not part of what anybody reads.
  View: ({ children, testID }: Container & { testID?: string }) =>
    testID === 'status-room' || testID === 'note-room' ? null : <div data-testid={testID}>{children}</div>,
  useWindowDimensions: () => ({ width: 375, fontScale: 1 }),
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
  StyleSheet: { create: (styles: unknown) => styles },
  FlatList: ({ data, renderItem, ListHeaderComponent, ListFooterComponent, keyExtractor }: List) => (
    <>
      {ListHeaderComponent}
      {data.map((item) => (
        <Fragment key={keyExtractor(item)}>{renderItem({ item })}</Fragment>
      ))}
      {ListFooterComponent}
    </>
  ),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock('react-i18next', () => {
  const words = {
    i18n: { language: 'en-US' },
    t: (key: string, args?: Record<string, unknown>) => [key, ...Object.values(args ?? {})].join(' '),
  };
  return { useTranslation: () => words };
});
vi.mock('../../../lib/clock', () => ({ nowMs: () => new Date(2026, 11, 21, 23, 0).getTime() }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../NavigationChevron', () => ({ NavigationChevron: () => null }));
vi.mock('../../Text', () => ({ Text: ({ children }: Container) => <span>{children}</span> }));
vi.mock('../use-cloud-line', () => ({
  useCloudMarkWords: () => null,
  useCloudLine: () => ({ stage: null }),
  useLineWords: () => ({}),
  useSameIds: (ids: unknown) => ids,
}));
vi.mock('../AttemptStill', () => ({
  AttemptStill: ({ attempt }: { attempt: { id: string; coverMs: number } }) => {
    drawn(attempt.id, attempt.coverMs);
    return null;
  },
}));
vi.mock('../../ClimbRowReservedLine', () => ({ ClimbRowReservedLine: () => null }));
vi.mock('../FindVideos', () => ({ FindVideos: () => <p>find videos</p> }));
vi.mock('../ClimbHeading', () => ({
  ClimbHeading: ({ project, detail }: { project: AttemptProject; detail: string }) => (
    <span>{[project.climbName, 'V5', detail].join(', ')}</span>
  ),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, accessibilityLabel, accessibilityValue, onPress, disabled, testID }: Pressable) => (
    <button
      data-testid={testID}
      aria-label={accessibilityLabel}
      value={accessibilityValue?.text}
      onClick={onPress}
      disabled={disabled}
    >
      {children}
    </button>
  ),
}));

const project: AttemptProject = {
  boardName: 'tension',
  layoutId: 8,
  angle: 40,
  isMirror: false,
  climbUuid: 'one',
  climbName: 'Night Shift',
  tickUuid: 'tick1',
  sessionId: 's1',
};
const evening = new Date(2026, 11, 21, 18, 0).getTime();
const film = (id: string, minutes: number | null, patch: Partial<ReviewClip> = {}): ReviewClip => ({
  id,
  addedAt: 1,
  filmedMs: minutes === null ? null : evening + minutes * 60_000,
  durationMs: 6001,
  width: 540,
  height: 960,
  bytes: 100,
  project: null,
  outcome: null,
  ...patch,
});
const tried = film('tried', 0);
const sent = film('sent', 4);
const unknown = [film('u1', 30), film('u2', 32)];
const gone = film('gone', 60, { missing: true });
const suggested = { project, wallAt: null, tickAt: evening + 5 * 60_000 };
const matches = new Map<string, ReviewMatch>(
  ['tried', 'sent'].map((id) => [id, { suggested, candidates: [suggested] }]),
);
const outcomes = new Map<string, OutcomeSuggestion>([
  ['tried', { outcome: 'try', source: 'log' }],
  ['sent', { outcome: 'send', source: 'log' }],
]);
const group = (clips: ReviewClip[]) =>
  groupReadings(readClips(clips, matches, outcomes), matches, () => suggested.tickAt);
const actions = { onOpen: vi.fn(), onFlip: vi.fn(), onChange: vi.fn() };
const props = { archive: {} as Archive, isReading: false, busy: false, ...actions };
const names = (id: string) => screen.queryAllByTestId(id).map((node) => node.getAttribute('aria-label'));

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('the list of imported videos', () => {
  it('piles videos per climb, flips a result in place and opens a video on a tap', () => {
    render(<ReviewList {...props} groups={group([tried, sent, ...unknown])} />);
    expect(screen.getByText('bulk.ready 2 4')).toBeTruthy();
    expect(screen.getByText('bulk.readyRest 2')).toBeTruthy();
    const [logged, open] = screen.getAllByTestId<HTMLButtonElement>('review-group');
    // The whole heading is read out, grade included, and the size of the pile after it.
    expect(logged.getAttribute('aria-label')).toBeNull();
    expect(logged.textContent).toMatch(/^Night Shift, V5, .*bulk.logged.*bulk.change$/);
    expect(logged.value).toBe('bulk.videos 2');
    expect(open.textContent).toMatch(/^share.title.*bulk.videos 2/);
    expect(names('review-outcome').map((name) => name?.split(',')[0])).toEqual([
      'bulk.attempt',
      'bulk.ascent',
      'bulk.unreviewed',
      'bulk.unreviewed',
    ]);
    fireEvent.click(screen.getAllByTestId('review-outcome')[0]);
    expect(actions.onFlip).toHaveBeenCalledWith(expect.objectContaining({ clip: tried }), 'send');
    fireEvent.click(screen.getAllByTestId('review-row')[1]);
    expect(actions.onOpen).toHaveBeenCalledWith('sent');
    fireEvent.click(screen.getAllByTestId('review-group')[1]);
    expect(actions.onChange).toHaveBeenCalledWith(['u1', 'u2']);
  });

  it('names the day, with its year when that is not this one', () => {
    const { rerender } = render(<ReviewList {...props} groups={group([tried, sent])} />);
    expect(screen.getByText('bulk.today')).toBeTruthy();
    expect(screen.queryByText(/December/)).toBeNull();
    rerender(<ReviewList {...props} groups={group([film('old', -24 * 60), tried, film('undated', null)])} />);
    const days = screen.getAllByText(/December|^bulk.(today|unknown)$/).map((node) => node.textContent);
    expect(days[0]).toBe('bulk.today');
    expect(days[1]).toContain('20');
    expect(days[2]).toBe('bulk.unknown');
    rerender(<ReviewList {...props} groups={group([film('ancient', -400 * 24 * 60)])} />);
    expect(screen.getByText(/2025/)).toBeTruthy();
  });

  it('says a file is gone instead of asking what it shows, and never counts it as one to answer', () => {
    render(<ReviewList {...props} groups={group([gone])} />);
    expect(names('review-outcome')).toEqual([]);
    expect(names('review-row')[0]).toContain('attempts.missing');
    expect(screen.getByText('bulk.videos 1')).toBeTruthy();
    cleanup();
    render(<ReviewList {...props} groups={group([sent, gone])} />);
    expect(screen.getByText('bulk.ready 1 1')).toBeTruthy();
    expect(screen.getByText('bulk.private')).toBeTruthy();
  });

  it('says why there is nothing to save, and when Save comes back during a check', () => {
    const { rerender } = render(<ReviewList {...props} groups={group(unknown)} />);
    expect(screen.getByText('bulk.nothingReady')).toBeTruthy();
    expect(screen.getByText('bulk.saveNoneHint')).toBeTruthy();
    const endings = {
      running: true,
      hints: new Map(),
      skipReasons: new Map(),
      likely: [],
      checked: 1,
      total: 2,
    } as unknown as EndingScan;
    rerender(<ReviewList {...props} groups={group([tried, sent])} endings={endings} onWatchEnding={vi.fn()} />);
    expect(screen.getByText('bulk.scanningSave')).toBeTruthy();
  });

  it('asks nothing about a video while the logbook is still being read', () => {
    render(<ReviewList {...props} isReading groups={group([tried, ...unknown])} />);
    expect(screen.getByText('bulk.matching')).toBeTruthy();
    expect(screen.queryAllByTestId('review-group')).toEqual([]);
    expect(names('review-outcome')).toEqual([]);
    // When it was filmed is known, and that stays.
    expect(screen.getAllByText(/^6:\d\d/)).toHaveLength(3);
  });

  it('keeps a place for the videos that are still coming in, and leaves the words to the row above', () => {
    const slot = { fraction: null, received: null, slow: false };
    const job = {
      phase: 'importing',
      total: 4,
      slots: [
        { ...slot, index: 2, state: 'loading' },
        { ...slot, index: 3, state: 'waiting' },
      ],
    } as unknown as ImportJob;
    render(<ReviewList {...props} groups={group([tried, sent])} job={job} />);
    expect(screen.queryByTestId('review-status')).toBeNull();
    expect(screen.getAllByTestId('skeleton-row')).toHaveLength(2);
  });
});

it('keeps the results of both checks visible and only the active Stop button live', () => {
  const batch = {
    pending: 2,
    found: 0,
    reviewed: 0,
    failed: 0,
    mismatched: 0,
    cooling: false,
    disabled: false,
    progress: undefined,
    start: vi.fn(),
    stop: vi.fn(),
    review: vi.fn(),
  };
  const list = { ...props, groups: group(unknown), endings: untouchedScan, onWatchEnding: vi.fn() };
  const { rerender } = render(<ReviewList {...list} batchTurns={batch} />);
  const panel = () => screen.getByTestId('review-check').textContent;
  fireEvent.click(screen.getByTestId('find-tries'));
  expect(batch.start).toHaveBeenCalledOnce();
  rerender(<ReviewList {...list} batchTurns={{ ...batch, progress: { checked: 1, total: 2 } }} />);
  expect(screen.queryByTestId('review-endings')).toBeNull();
  fireEvent.click(screen.getByTestId('stop-tries'));
  expect(batch.stop).toHaveBeenCalledOnce();
  const interrupted = { ...untouchedScan, interrupted: true };
  rerender(<ReviewList {...list} endings={interrupted} batchTurns={{ ...batch, cooling: true }} />);
  expect(panel()).toContain('bulk.scanInterrupted');
  expect(panel()).toContain('turns.cooling');
  const done = { ...untouchedScan, checked: 1 };
  rerender(<ReviewList {...list} endings={done} batchTurns={{ ...batch, pending: 0 }} />);
  expect(panel()).toContain('bulk.noEndings');
  expect(panel()).toContain('turns.noBreaks');
  rerender(<ReviewList {...list} endings={done} batchTurns={{ ...batch, pending: 1, failed: 1, found: 1 }} />);
  expect(panel()).toContain('turns.skipped 1');
  fireEvent.click(screen.getByTestId('review-tries'));
  expect(batch.review).toHaveBeenCalledOnce();
  rerender(<ReviewList {...list} endings={done} batchTurns={{ ...batch, pending: 0, mismatched: 1 }} />);
  expect(panel()).toContain('bulk.scanTiming 1');
  expect(screen.queryByTestId('find-tries')).toBeNull();
});

it('opens possible sends without flipping or saving a result', () => {
  const open = vi.fn();
  const scan = {
    defaults: new Map(),
    isRunning: () => false,
    running: false,
    interrupted: false,
    cooling: false,
    enabled: true,
    start: vi.fn(),
    stop: vi.fn(),
    checked: 2,
    skipped: 0,
    skipReasons: new Map(),
    total: 2,
    trims: undefined,
    likely: [sent],
    uncertain: tried,
    hints: new Map<string, Ending>([
      [sent.id, { loop: [1, 6], priority: 'possible' }],
      [tried.id, { loop: [1, 6], priority: 'check' }],
    ]),
  };
  // Neither has a log to answer for it.
  const unlabelled = (clips: ReviewClip[]) =>
    groupReadings(readClips(clips, matches, new Map(), scan.hints), matches, () => undefined);
  const groups = unlabelled([tried, sent]);
  const { rerender } = render(<ReviewList {...props} groups={groups} endings={scan} onWatchEnding={open} />);
  expect(screen.getByText('bulk.possibleSend')).toBeTruthy();
  expect(screen.getByText('bulk.checkFinish')).toBeTruthy();
  fireEvent.click(screen.getByTestId('review-endings'));
  expect(open).toHaveBeenCalledWith(sent.id);
  fireEvent.click(screen.getAllByTestId('review-row')[1]);
  expect(open).toHaveBeenCalledTimes(2);
  expect(open).toHaveBeenLastCalledWith(sent.id);
  expect(actions.onFlip).not.toHaveBeenCalled();
  const trims = {
    remaining: 1,
    offered: new Map([[sent.id, { startMs: 2000, endMs: 6000 }]]),
    choose: vi.fn(),
    apply: vi.fn(),
    clear: vi.fn(),
    selected: new Map(),
  };
  rerender(<ReviewList {...props} groups={unlabelled([sent])} endings={{ ...scan, trims }} onWatchEnding={open} />);
  expect(names('review-row')[0]).toContain('bulk.trimAvailable');
  const selected = new Map([[sent.id, { startMs: 2000, endMs: 6000 }]]);
  rerender(
    <ReviewList
      {...props}
      groups={group([{ ...sent, outcome: 'send' }])}
      endings={{ ...scan, total: 0, checked: 0, likely: [], hints: new Map(), trims: { ...trims, selected } }}
      onWatchEnding={open}
    />,
  );
  expect(screen.getByText('bulk.trimmedLength 0:04')).toBeTruthy();
  expect(drawn).toHaveBeenLastCalledWith(sent.id, 4000);
  rerender(<ReviewList {...props} groups={groups} endings={{ ...scan, likely: [] }} onWatchEnding={open} />);
  fireEvent.click(screen.getByTestId('review-endings'));
  expect(open).toHaveBeenLastCalledWith(tried.id);
  rerender(
    <ReviewList
      {...props}
      groups={groups}
      endings={{ ...scan, checked: 1, running: true, likely: [] }}
      onWatchEnding={open}
    />,
  );
  fireEvent.click(screen.getByTestId('review-endings'));
  expect(scan.stop).toHaveBeenCalledOnce();
  rerender(
    <ReviewList {...props} groups={groups} endings={{ ...scan, checked: 1, interrupted: true }} onWatchEnding={open} />,
  );
  expect(screen.getByText('bulk.retryScan')).toBeTruthy();
  expect(screen.getByText(/bulk.scanInterrupted/)).toBeTruthy();
  rerender(
    <ReviewList
      {...props}
      groups={groups}
      endings={{ ...scan, checked: 1, interrupted: true, cooling: true }}
      onWatchEnding={open}
    />,
  );
  expect(screen.getByText(/bulk.scanCooling/)).toBeTruthy();
  expect(screen.queryByText(/bulk.scanInterrupted/)).toBeNull();
  fireEvent.click(screen.getByTestId('review-endings'));
  expect(scan.start).toHaveBeenCalledOnce();
  rerender(
    <ReviewList {...props} groups={groups} endings={{ ...scan, checked: 1, skipped: 1 }} onWatchEnding={open} />,
  );
  expect(screen.getByText('bulk.photosSkipped 1')).toBeTruthy();
  fireEvent.click(screen.getByTestId('review-endings'));
  expect(open).toHaveBeenLastCalledWith(sent.id);
  expect(actions.onFlip).not.toHaveBeenCalled();
  const issues = new Map([
    [tried.id, 'duration'],
    [sent.id, 'unreadable'],
  ] as const);
  const skipped = {
    ...scan,
    checked: 0,
    skipped: 2,
    skipReasons: issues,
    likely: [],
    uncertain: undefined,
    hints: new Map(),
  };
  const disputed = new Map<string, OutcomeSuggestion>([
    [sent.id, { source: 'log', outcome: 'send', isDisputed: true }],
  ]);
  const waiting = groupReadings(readClips([tried, sent], matches, disputed), matches, () => suggested.tickAt);
  rerender(<ReviewList {...props} groups={waiting} endings={skipped} onWatchEnding={open} />);
  expect(screen.getByText('bulk.photosSkipped 2')).toBeTruthy();
  expect(screen.getByText('bulk.timingDiffers')).toBeTruthy();
  expect(screen.getByText('bulk.scanFailed')).toBeTruthy();
  expect(screen.getByText('bulk.checkFinish')).toBeTruthy();
  expect(names('review-row')[1]).toContain('bulk.checkFinish');
  expect(names('review-row')[0]).toContain('bulk.timingDiffers');
  expect(names('review-row')[1]).toContain('bulk.scanFailed');
  fireEvent.click(screen.getAllByTestId('review-row')[0]);
  expect(props.onOpen).toHaveBeenLastCalledWith(tried.id);
  rerender(
    <ReviewList
      {...props}
      groups={groups}
      endings={{ ...scan, likely: [], hints: new Map([[tried.id, { priority: 'check' }]]) }}
      onWatchEnding={open}
    />,
  );
  expect(screen.getByText('bulk.noEndings')).toBeTruthy();
  fireEvent.click(screen.getByTestId('review-endings'));
  expect(open).toHaveBeenLastCalledWith(tried.id);
});

it('offers only trims once every video has a label, and names what a tap does', () => {
  const scan = {
    enabled: true,
    running: false,
    checked: 0,
    skipped: 0,
    skipReasons: new Map(),
    total: 2,
    likely: [],
    hints: new Map<string, Ending>([[sent.id, { priority: 'check' }]]),
    stop: vi.fn(),
  } as unknown as EndingScan;
  const read = (clips: ReviewClip[]) =>
    groupReadings(readClips(clips, matches, outcomes, scan.hints), matches, () => suggested.tickAt);
  const { rerender } = render(
    <ReviewList {...props} groups={read([tried, sent])} endings={scan} onWatchEnding={vi.fn()} />,
  );
  expect(screen.getByText('bulk.suggestTrims')).toBeTruthy();
  expect(screen.queryByText('bulk.scan')).toBeNull();
  // The logged send keeps its label beside the hint.
  expect(names('review-outcome').map((name) => name?.split(',')[0])).toEqual(['bulk.attempt', 'bulk.ascent']);
  expect(names('review-row')[1]).toContain('bulk.checkFinish');
  const running = { ...scan, running: true };
  rerender(<ReviewList {...props} groups={read([tried, sent])} endings={running} onWatchEnding={vi.fn()} />);
  fireEvent.click(screen.getByTestId('review-endings'));
  expect(scan.stop).toHaveBeenCalledOnce();
  rerender(<ReviewList {...props} groups={read([tried, ...unknown])} endings={scan} onWatchEnding={vi.fn()} />);
  expect(screen.getByText('bulk.scan')).toBeTruthy();
  fireEvent.click(screen.getAllByTestId('review-outcome')[1]);
  expect(actions.onFlip).toHaveBeenLastCalledWith(expect.objectContaining({ clip: unknown[0] }), 'try');
});
