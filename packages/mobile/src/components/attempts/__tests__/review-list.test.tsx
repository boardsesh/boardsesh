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
import type { Ending, EndingScan } from '../../../lib/attempts/use-ending-scan';
import { ReviewList } from '../ReviewList';
import { ReviewTopBar } from '../ReviewTopBar';
import type { VideoReview } from '../use-video-review';

type Container = { children: ReactNode };
type List = {
  data: unknown[];
  renderItem: (row: { item: unknown }) => ReactNode;
  keyExtractor: (item: unknown) => string;
  ListHeaderComponent: ReactNode;
};
type Pressable = Container & {
  accessibilityValue?: { text: string };
  accessibilityLabel: string;
  onPress: () => void;
  disabled: boolean;
  testID: string;
};
type Action = { label: string; onPress: () => void; disabled?: boolean; accessibilityHint?: string };
type Bar = {
  title: string;
  subtitle?: string;
  leading?: { kind: string; onPress: () => void };
  trailing?: Action;
  trailingAccessory?: ReactNode;
};

const { drawn } = vi.hoisted(() => ({ drawn: vi.fn() }));
vi.mock('react-native', () => ({
  View: ({ children }: Container) => <div>{children}</div>,
  useWindowDimensions: () => ({ width: 375, fontScale: 1 }),
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
  StyleSheet: { create: (styles: unknown) => styles },
  FlatList: ({ data, renderItem, ListHeaderComponent, keyExtractor }: List) => (
    <>
      {ListHeaderComponent}
      {data.map((item) => (
        <Fragment key={keyExtractor(item)}>{renderItem({ item })}</Fragment>
      ))}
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
vi.mock('../../Text', () => ({ Text: ({ children }: Container) => <span>{children}</span> }));
vi.mock('../AttemptStill', () => ({
  AttemptStill: ({ attempt }: { attempt: { id: string; coverMs: number } }) => {
    drawn(attempt.id, attempt.coverMs);
    return null;
  },
}));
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
vi.mock('../../ChromeIconButton', () => ({
  ChromeIconButton: ({ accessibilityLabel, onPress, disabled }: Pressable) => (
    <button aria-label={accessibilityLabel} onClick={onPress} disabled={disabled} />
  ),
}));
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({ title, subtitle, leading, trailing, trailingAccessory }: Bar) => (
    <>
      <h1>{[title, subtitle].filter(Boolean).join(' | ')}</h1>
      {leading ? <button onClick={leading.onPress}>{leading.kind}</button> : null}
      {trailingAccessory}
      {trailing ? (
        <button onClick={trailing.onPress} disabled={trailing.disabled} title={trailing.accessibilityHint}>
          {trailing.label}
        </button>
      ) : null}
    </>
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
const props = { archive: {} as Archive, loading: false, busy: false, ...actions };
const names = (id: string) => screen.queryAllByTestId(id).map((node) => node.getAttribute('aria-label'));

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('the list of imported videos', () => {
  it('piles videos per climb, flips a result in place and opens a video on a tap', () => {
    render(<ReviewList {...props} groups={group([tried, sent, ...unknown])} />);
    expect(screen.getByText('bulk.matched 2 4')).toBeTruthy();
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

  it('names the day unless every video is from today, with its year when that is not this one', () => {
    const { rerender } = render(<ReviewList {...props} groups={group([tried, sent])} />);
    expect(screen.queryByText(/December/)).toBeNull();
    rerender(<ReviewList {...props} groups={group([film('old', -24 * 60), tried, film('undated', null)])} />);
    const days = screen.getAllByText(/December|^bulk.unknown$/).map((node) => node.textContent);
    expect(days[0]).toContain('21');
    expect(days[1]).toContain('20');
    expect(days[2]).toBe('bulk.unknown');
    rerender(<ReviewList {...props} groups={group([film('ancient', -400 * 24 * 60)])} />);
    expect(screen.getByText(/2025/)).toBeTruthy();
  });

  it('says a file is gone instead of asking what it shows, and claims no match while still looking', () => {
    render(<ReviewList {...props} loading groups={group([gone])} />);
    expect(names('review-outcome')).toEqual([]);
    expect(names('review-row')[0]).toContain('attempts.missing');
    expect(screen.getByText('bulk.matching')).toBeTruthy();
    expect(screen.queryByText(/bulk.matched/)).toBeNull();
    cleanup();
    render(<ReviewList {...props} groups={group(unknown)} />);
    expect(screen.getByText('bulk.videos 2')).toBeTruthy();
    expect(screen.queryByText(/bulk.matched/)).toBeNull();
  });
});

describe('the bar above the review', () => {
  const calls = { back: vi.fn(), add: vi.fn(), finish: vi.fn(), showList: vi.fn() };
  const say = (patch: object) =>
    ({
      place: { screen: 'list' },
      busy: false,
      count: 2,
      clips: [tried, sent],
      ordered: [tried, sent],
      canAdd: true,
      ...calls,
      ...patch,
    }) as unknown as VideoReview;
  const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

  it('saves with the number it is about to file, and explains itself when there is nothing yet', () => {
    const { rerender } = render(<ReviewTopBar review={say({})} />);
    fireEvent.click(button('bulk.save 2'));
    fireEvent.click(button('bulk.more'));
    fireEvent.click(button('close'));
    expect([calls.finish, calls.add, calls.back].map((call) => call.mock.calls.length)).toEqual([1, 1, 1]);
    rerender(<ReviewTopBar review={say({ count: 0, canAdd: false })} />);
    expect(button('bulk.saveNone').disabled).toBe(true);
    expect(button('bulk.saveNone').title).toBe('bulk.saveNoneHint');
    expect(button('bulk.more').disabled).toBe(true);
    rerender(<ReviewTopBar review={say({ endings: { running: true } })} />);
    expect(button('bulk.save 2').disabled).toBe(true);
    rerender(<ReviewTopBar review={say({ clips: [], count: 0 })} />);
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('offers Undo on the list only while there is something to take back', () => {
    const undo = vi.fn();
    const { rerender } = render(<ReviewTopBar review={say({ canUndo: true, undo })} />);
    fireEvent.click(button('bulk.undo'));
    expect(undo).toHaveBeenCalledTimes(1);
    rerender(<ReviewTopBar review={say({ canUndo: false })} />);
    expect(screen.queryByRole('button', { name: 'bulk.undo' })).toBeNull();
  });

  it('goes back to what is left after a save, and closes when nothing is', () => {
    const { rerender } = render(<ReviewTopBar review={say({ place: { screen: 'saved' }, clips: [sent] })} />);
    fireEvent.click(button('bulk.reviewSelection 1'));
    expect(calls.showList).toHaveBeenCalledTimes(1);
    rerender(<ReviewTopBar review={say({ place: { screen: 'saved' }, clips: [] })} />);
    expect(screen.queryByText('close')).toBeNull();
    fireEvent.click(button('actions.done'));
    expect(calls.back).toHaveBeenCalledTimes(1);
  });

  it('leaves a single video with a close, and one of many with a way back to the list', () => {
    const reading = { clip: tried };
    const { rerender } = render(
      <ReviewTopBar
        review={say({ place: { screen: 'play' }, isAlone: true, reading, index: 0, ordered: [reading] })}
      />,
    );
    expect(button('close')).toBeTruthy();
    rerender(<ReviewTopBar review={say({ place: { screen: 'play' }, reading, index: 0 })} />);
    expect(button('back')).toBeTruthy();
    expect(screen.getByRole('heading').textContent).toContain('bulk.position 1 2');
  });

  it('offers a single scan, then switches between applying and undoing only that cut', () => {
    const reading = { clip: tried };
    const player = { place: { screen: 'play' }, reading, index: 0, ordered: [reading] };
    const checkSingle = vi.fn();
    const changeTrim = vi.fn();
    const { rerender } = render(<ReviewTopBar review={say({ ...player, isAlone: true, checkSingle })} />);
    fireEvent.click(button('bulk.scanOne'));
    expect(checkSingle).toHaveBeenCalledOnce();
    rerender(<ReviewTopBar review={say({ ...player, changeTrim })} />);
    fireEvent.click(button('bulk.useTrim'));
    rerender(<ReviewTopBar review={say({ ...player, changeTrim, trimmed: true, busy: true })} />);
    expect(button('bulk.undoTrim').disabled).toBe(true);
    rerender(<ReviewTopBar review={say({ ...player, changeTrim, trimmed: true })} />);
    fireEvent.click(button('bulk.undoTrim'));
    expect(changeTrim).toHaveBeenCalledTimes(2);
    rerender(<ReviewTopBar review={say(player)} />);
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });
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
  rerender(<ReviewList {...props} groups={groups} endings={{ ...scan, trims }} onWatchEnding={open} />);
  fireEvent.click(screen.getByText('bulk.useTrims 1'));
  expect(trims.apply).toHaveBeenCalledOnce();
  expect(screen.queryByText('bulk.previewTrims')).toBeNull();
  const single = {
    ...scan,
    total: 1,
    checked: 1,
    hints: new Map([[sent.id, scan.hints.get(sent.id)!]]),
    uncertain: undefined,
  };
  rerender(<ReviewList {...props} groups={unlabelled([sent])} endings={{ ...single, trims }} onWatchEnding={open} />);
  expect(screen.getByText('bulk.endingFound')).toBeTruthy();
  expect(screen.getByText('bulk.useTrim')).toBeTruthy();
  rerender(
    <ReviewList
      {...props}
      groups={unlabelled([sent])}
      endings={{ ...single, trims: { ...trims, remaining: 0 } }}
      onWatchEnding={open}
    />,
  );
  fireEvent.click(screen.getByText('bulk.useTrim'));
  expect(trims.choose).toHaveBeenCalledWith(sent.id, true);
  expect(names('review-row')[0]).toContain('bulk.trimAvailable');
  const selected = new Map([[sent.id, { startMs: 2000, endMs: 6000 }]]);
  rerender(
    <ReviewList
      {...props}
      groups={unlabelled([sent])}
      endings={{ ...single, trims: { ...trims, selected, remaining: 0 } }}
      onWatchEnding={open}
    />,
  );
  expect(screen.getByText('compare.play')).toBeTruthy();
  expect(screen.queryByText('bulk.endingFound')).toBeNull();
  const openingOnly = { ...single, likely: [], hints: new Map() };
  rerender(
    <ReviewList {...props} groups={unlabelled([sent])} endings={{ ...openingOnly, trims }} onWatchEnding={open} />,
  );
  expect(screen.queryByTestId('review-endings')).toBeNull();
  expect(screen.getByText('bulk.useTrim')).toBeTruthy();
  rerender(
    <ReviewList
      {...props}
      groups={unlabelled([sent])}
      endings={{ ...openingOnly, trims: { ...trims, selected, remaining: 0 } }}
      onWatchEnding={open}
    />,
  );
  open.mockClear();
  fireEvent.click(screen.getByText('compare.play'));
  expect(open).toHaveBeenCalledExactlyOnceWith(sent.id);
  rerender(
    <ReviewList
      {...props}
      groups={group([{ ...sent, outcome: 'send' }])}
      endings={{
        ...scan,
        total: 0,
        checked: 0,
        likely: [],
        uncertain: undefined,
        hints: new Map(),
        trims: { ...trims, selected, remaining: 0 },
      }}
      onWatchEnding={open}
    />,
  );
  expect(screen.getByText('bulk.trimmedLength 0:04')).toBeTruthy();
  expect(drawn).toHaveBeenLastCalledWith(sent.id, 4000);
  expect(screen.getByText('bulk.previewTrims')).toBeTruthy();
  expect(screen.queryByText(/bulk.useTrims/)).toBeNull();
  expect(screen.queryByTestId('review-endings')).toBeNull();
  expect(screen.queryByText('bulk.noEndings')).toBeNull();
  fireEvent.click(screen.getByText('bulk.undoTrim'));
  expect(trims.choose).toHaveBeenLastCalledWith(sent.id, false);
  expect(trims.clear).not.toHaveBeenCalled();
  rerender(
    <ReviewList
      {...props}
      groups={groups}
      endings={{ ...scan, trims: { ...trims, remaining: 0, selected } }}
      onWatchEnding={open}
    />,
  );
  fireEvent.click(screen.getByText('bulk.undoTrims 1'));
  expect(trims.clear).toHaveBeenCalledOnce();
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
  fireEvent.click(screen.getByText('bulk.retryScan'));
  expect(scan.start).toHaveBeenCalledTimes(2);
  expect(actions.onFlip).not.toHaveBeenCalled();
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

it('leaves out the check once every video has a label, and names what a tap does', () => {
  const scan = {
    enabled: true,
    running: false,
    checked: 0,
    skipped: 0,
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
  expect(screen.queryByTestId('review-endings')).toBeNull();
  expect(screen.queryByText('bulk.scanNote')).toBeNull();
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
