// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ReviewClip } from '../../../lib/attempts/review';
import { acceptedReadings, readClips } from '../../../lib/attempts/review-groups';
import { endingScan } from '../../../lib/attempts/ending-scan-engine';
import type { Archive } from '../../../lib/attempts/use-archive';
import { type Ending, type EndingScan, useEndingScan } from '../../../lib/attempts/use-ending-scan';
import { ReviewEndings } from '../ReviewEndings';

type Pressable = { children: ReactNode; onPress: () => void; testID?: string };
const reviewEnding = vi.hoisted(() => vi.fn());
vi.mock('../../../../modules/attempt-storage/src', () => ({
  attemptStorage: { reserveEnding: () => 'token', cancelEnding: vi.fn(), reviewEnding },
}));
vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  // The room for longer notes is not part of what anybody reads.
  View: ({ children, style, testID }: { children: ReactNode; style: unknown; testID?: string }) =>
    testID === 'note-room' ? null : (
      <div data-testid={testID} data-style={JSON.stringify(style)}>
        {children}
      </div>
    ),
  useWindowDimensions: () => ({ width: 375, fontScale: 1 }),
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, args?: Record<string, unknown>) => [key, ...Object.values(args ?? {})].join(' '),
  }),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: { children: ReactNode }) => <span>{children}</span> }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, onPress, testID }: Pressable) => (
    <button data-testid={testID} onClick={onPress}>
      {children}
    </button>
  ),
}));
afterEach(() => {
  cleanup();
  endingScan.forget();
});

const start = vi.fn();
const scan = (patch: object = {}) =>
  ({
    enabled: true,
    running: false,
    interrupted: false,
    cooling: false,
    checked: 0,
    skipped: 0,
    skipReasons: new Map(),
    total: 2,
    likely: [],
    uncertain: undefined,
    hints: new Map<string, Ending>(),
    trims: undefined,
    start,
    ...patch,
  }) as unknown as EndingScan;
const words = () => [...document.querySelectorAll('span')].map(({ textContent }) => textContent);
const show = (patch: object, hasOpen: boolean, single = false) => {
  cleanup();
  render(<ReviewEndings scan={scan(patch)} open={vi.fn()} single={single} hasOpen={hasOpen} />);
  return words();
};

it('finds sends while a video has no label, and only suggests trims after that', () => {
  expect(show({}, true)).toEqual(['bulk.scan', 'bulk.scanNote']);
  expect(show({}, false)).toEqual(['bulk.suggestTrims', 'bulk.suggestTrimsNote']);
  expect(show({ total: 1 }, false, true)).toEqual(['bulk.suggestTrims', 'bulk.suggestTrimsNote']);
  fireEvent.click(screen.getByTestId('review-endings'));
  expect(start).toHaveBeenCalledOnce();
  expect(show({ running: true, checked: 1 }, false)[0]).toBe('bulk.stopScan 1 2');
  expect(show({ interrupted: true, checked: 1 }, false)).toEqual(['bulk.retryScan', 'bulk.scanInterrupted 1 2']);
});

const cut = { startMs: 0, endMs: 6000 };
const offered = new Map([['a', cut]]);
const trims = { offered, selected: new Map(), remaining: 1, choose: vi.fn(), apply: vi.fn(), clear: vi.fn() };
const applied = { ...trims, selected: offered, remaining: 0 };
const hints = new Map<string, Ending>([['a', { priority: 'check', loop: [1, 6] }]]);
const press = () => fireEvent.click(screen.getByTestId('review-endings'));

it('suggests a download only when Photos reported every skipped video was in iCloud', () => {
  const skipped = (first: string, second: string) =>
    show(
      {
        skipped: 2,
        skipReasons: new Map([
          ['a', first],
          ['b', second],
        ]),
      },
      true,
    );
  expect(skipped('cloud', 'cloud')).toEqual(['bulk.retryScan', 'bulk.scanCloud 2']);
  expect(skipped('duration', 'duration')).toEqual(['bulk.retryScan', 'bulk.scanTiming 2']);
  expect(skipped('cloud', 'unreadable')).toEqual(['bulk.retryScan', 'bulk.photosSkipped 2']);
  expect(skipped('verification', 'unknown')).toEqual(['bulk.retryScan', 'bulk.photosSkipped 2']);
});

const archive = { current: () => true, key: 'owner', uri: () => 'local' } as unknown as Archive;
const project = {
  boardName: 'kilter',
  layoutId: 8,
  climbUuid: 'a',
  climbName: 'Slab',
  angle: 40,
  isMirror: false,
  tickUuid: null,
  sessionId: null,
} as const;
const labelled = (outcome: 'send' | 'try'): ReviewClip => ({
  id: outcome,
  outcome,
  project,
  addedAt: 1,
  filmedMs: null,
  durationMs: 30_000,
  width: 540,
  height: 960,
  bytes: 1000,
});

it('offers trims after manual labels and saves only the approved cuts with the original answers', async () => {
  const clips = [labelled('send'), labelled('try')];
  reviewEnding.mockReset();
  reviewEnding
    .mockResolvedValueOnce({ anchorMs: 10_000, rank: 0.1, trimStartMs: 1000, trimEndMs: 12_000 })
    .mockResolvedValueOnce({ anchorMs: 14_000, rank: 0.99, trimStartMs: 2000, trimEndMs: 16_000 });
  const save = vi.fn();
  function Review() {
    const endings = useEndingScan(archive, clips, true);
    if (!endings) {
      return null;
    }
    const readings = readClips(clips, new Map(), endings.defaults, endings.hints);
    const onSave = () => save(acceptedReadings(readings, endings.trims?.selected));
    return (
      <>
        <ReviewEndings
          scan={endings}
          open={vi.fn()}
          single={false}
          hasOpen={readings.some(({ outcome }) => !outcome)}
        />
        <button onClick={onSave}>Save</button>
      </>
    );
  }
  render(<Review />);
  expect(words()).toEqual(['bulk.suggestTrims', 'bulk.suggestTrimsNote']);
  expect(reviewEnding).not.toHaveBeenCalled();
  press();
  await waitFor(() => expect(words()).toEqual(['bulk.useTrims 2']));
  fireEvent.click(screen.getByText('Save'));
  expect(save).toHaveBeenLastCalledWith(new Map(clips.map(({ id, outcome }) => [id, { project, outcome }])));
  press();
  expect(words()).toEqual(['bulk.undoTrims 2', 'bulk.previewTrims']);
  fireEvent.click(screen.getByText('Save'));
  expect(save).toHaveBeenLastCalledWith(
    new Map([
      ['send', { project, outcome: 'send', trim: { startMs: 1000, endMs: 12_000 } }],
      ['try', { project, outcome: 'try', trim: { startMs: 2000, endMs: 16_000 } }],
    ]),
  );
  press();
  expect(words()).toEqual(['bulk.useTrims 2']);
  expect(reviewEnding).toHaveBeenCalledTimes(2);
});

it.each(['interrupted', 'skipped'] as const)('retries the %s trim after a logged attempt reopens', async (cause) => {
  const logged = { ...labelled('try'), outcome: null };
  const clips = [logged, labelled('send')];
  const outcomes = new Map([[logged.id, { source: 'log', outcome: 'try' } as const]]);
  reviewEnding
    .mockReset()
    .mockResolvedValueOnce({ anchorMs: 8000, rank: 0.95 })
    .mockResolvedValueOnce(cause === 'interrupted' ? { unavailable: 1, cooling: 1 } : { unreadable: 1 })
    .mockResolvedValueOnce({ anchorMs: 9000, rank: 0.1, trimStartMs: 1500, trimEndMs: 12_000 });
  const { result } = renderHook(() => useEndingScan(archive, clips, true, outcomes));
  await act(async () => result.current?.start());
  expect(result.current?.defaults.has(logged.id)).toBe(false);
  expect(result.current).toMatchObject({
    total: 2,
    checked: 1,
    running: false,
    cooling: cause === 'interrupted',
    skipped: cause === 'skipped' ? 1 : 0,
  });
  await act(async () => result.current?.start());
  expect(reviewEnding.mock.calls.map(([, , id]) => id)).toEqual(['try', 'send', 'send']);
  expect(result.current?.trims?.offered.get('send')).toEqual({ startMs: 1500, endMs: 12_000 });
  expect(result.current?.hints.has('send')).toBe(false);
});

it('ends a check of labelled videos with its trims, or says there are none', () => {
  expect(show({ checked: 2, hints }, false)).toEqual(['bulk.noTrims']);
  expect(show({ checked: 2, hints, trims }, false)).toEqual(['bulk.useTrims 1']);
  press();
  expect(trims.apply).toHaveBeenCalledOnce();
  expect(show({ checked: 2, hints, trims: applied }, false)).toEqual(['bulk.undoTrims 1', 'bulk.previewTrims']);
  press();
  expect(trims.clear).toHaveBeenCalledOnce();
  // Every video answered, with a cut still to undo.
  expect(show({ total: 0, trims: applied }, false)).toEqual(['bulk.undoTrims 1', 'bulk.previewTrims']);
  expect(show({ total: 0 }, false)).toEqual([]);
});

it('switches the one cut of a single video', () => {
  expect(show({ total: 1, checked: 1, trims }, true, true)).toEqual(['bulk.useTrim', 'bulk.noEndings']);
  press();
  expect(trims.choose).toHaveBeenLastCalledWith('a', true);
  expect(show({ total: 1, checked: 1, trims: applied }, true, true)).toEqual(['bulk.undoTrim']);
  press();
  expect(trims.choose).toHaveBeenLastCalledWith('a', false);
});

it('never shows more than one action and one note, with sends before trims', () => {
  const found = { checked: 2, hints, trims, likely: [{ id: 'a' }], uncertain: { id: 'b' } };
  const note = 'bulk.endingsFound 1 2';
  expect(show(found, true)).toEqual(['bulk.watchSends 1', note]);
  expect(show({ ...found, likely: [] }, true)).toEqual(['bulk.checkFinish', note]);
  const rest = { ...found, likely: [], uncertain: undefined };
  expect(show(rest, true)).toEqual(['bulk.useTrims 1', note]);
  expect(show({ ...rest, trims: undefined }, true)).toEqual(['bulk.watchEnding', note]);
  const missed = { ...rest, checked: 1, skipped: 1 };
  expect(show(missed, true)).toEqual(['bulk.useTrims 1', 'bulk.photosSkipped 1']);
  start.mockClear();
  expect(show({ ...missed, trims: applied }, true)).toEqual(['bulk.retryScan', 'bulk.photosSkipped 1']);
  press();
  expect(start).toHaveBeenCalledOnce();
});

it('counts the videos that look like sends', () => {
  expect(show({ checked: 2, likely: [{ id: 'a' }] }, true)[0]).toBe('bulk.watchSends 1');
});

it('keeps its height while there is an action, and leaves no gap without one', () => {
  const height = () => screen.queryByTestId('review-check')?.dataset.style?.match(/"minHeight":\d+/)?.[0];
  show({}, true);
  const before = height();
  expect(before).toBeDefined();
  show({ checked: 2, hints, trims }, false);
  expect(height()).toBe(before);
  show({ checked: 2, hints }, false);
  expect(height()).toBeUndefined();
  show({ total: 0 }, false);
  expect(screen.queryByTestId('review-check')).toBeNull();
});

it('gets the videos in iCloud after the labels that need a look, and before a new check or a trim', () => {
  const get = vi.fn();
  const cloud = { actions: [{ label: 'get', disabled: false, onPress: get, testID: 'get' }], note: 'in iCloud' };
  const first = (patch: object, hasOpen = true) => {
    cleanup();
    render(<ReviewEndings scan={scan(patch)} open={vi.fn()} single={false} hasOpen={hasOpen} cloud={cloud} />);
    return words()[0];
  };
  const found = { checked: 2, hints, trims };
  expect(first({ running: true, checked: 1 })).toBe('bulk.stopScan 1 2');
  expect(first({ ...found, likely: [{ id: 'a' }] })).toBe('bulk.watchSends 1');
  expect(first({ ...found, uncertain: { id: 'b' } })).toBe('bulk.checkFinish');
  expect([first(found), first({ checked: 1, skipped: 1 }), first({}), first({}, false)]).toEqual(Array(4).fill('get'));
  expect(words()).toEqual(['get', 'in iCloud']);
  fireEvent.click(screen.getByTestId('get'));
  expect(get).toHaveBeenCalledOnce();
});

it('keeps its height without a word where the videos can be in iCloud', () => {
  render(<ReviewEndings scan={scan({ total: 0 })} open={vi.fn()} single={false} hasOpen={false} keepsRoom />);
  expect(screen.getByTestId('review-check').dataset.style).toMatch(/minHeight/);
});
