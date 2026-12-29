// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type ComponentProps, type ReactNode, useEffect, useImperativeHandle } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyTurns } from '../../../lib/attempts/copy-turns';
import { readTurns } from '../../../lib/attempts/read-ending';
import type { Archive } from '../../../lib/attempts/use-archive';
import type { ClipPage } from '../../your-videos/ClipPage';
import { ReviewTurns } from '../ReviewTurns';

const phone = vi.hoisted(() => ({
  change: (_state: string) => {},
  playable: true,
  reduced: false,
  wrongTimeline: false,
  /** The second of the part that they are looking at. */
  at: vi.fn(() => 8.5),
}));
type Wrapper = { children?: ReactNode };
vi.mock('../../task-progress/TellMeRow', () => ({ TellMeRow: () => null }));
vi.mock('../../../lib/long-tasks/let-track-close', () => ({ letTrackClose: async () => {} }));
vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: (choices: { default?: unknown }) => choices.default },
  View: ({ children }: Wrapper) => <div>{children}</div>,
  ScrollView: ({ children, testID, style, contentContainerStyle }: Wrapper & Record<string, unknown>) => (
    <div data-testid={String(testID)} data-styles={JSON.stringify([style, contentContainerStyle])}>
      {children}
    </div>
  ),
  ActivityIndicator: () => null,
  StyleSheet: { create: (styles: object) => styles },
  useWindowDimensions: () => ({ width: 390, height: 844 }),
  AppState: {
    currentState: 'active',
    addEventListener: (_event: string, listener: typeof phone.change) => {
      phone.change = listener;
      return { remove: () => {} };
    },
  },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fields?: Record<string, number>) => [key, ...Object.values(fields ?? {})].join(' '),
  }),
}));
vi.mock('react-native-reanimated', () => ({ useReducedMotion: () => phone.reduced }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('../../../hooks/use-keep-awake-while', () => ({ useKeepAwakeWhile: () => {} }));
vi.mock('../../../lib/attempts/read-ending', () => ({ readTurns: vi.fn() }));
vi.mock('../../../lib/attempts/copy-turns', () => ({ copyTurns: vi.fn() }));
vi.mock('../FindTriesPage', () => ({
  default: ({ heading, onCancel }: { heading: string; onCancel: () => void }) => (
    <>
      <div>{heading}</div>
      <button onClick={onCancel}>stop</button>
    </>
  ),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: Wrapper) => <span>{children}</span> }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress, disabled }: { title: string; onPress: () => void; disabled?: boolean }) => (
    <button disabled={disabled} onClick={onPress}>
      {title}
    </button>
  ),
}));
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: () => null,
  SheetTopBarTrailingButton: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock('../../your-videos/use-sorting-source', () => ({
  useSortingSource: (_archive: Archive, _clip: unknown, { kept }: { kept: unknown }) => ({
    size: { width: 720, height: 1280 },
    still: null,
    watchable: phone.wrongTimeline ? null : { kept },
    notice: null,
  }),
}));
vi.mock('../../your-videos/ClipPage', () => ({
  ClipPage({ ref, page, watchable, seconds, start, onNews }: ComponentProps<typeof ClipPage>) {
    useImperativeHandle(ref, () => ({ at: phone.at }), []);
    useEffect(() => {
      if (phone.playable) {
        onNews?.('loaded');
      }
    }, [onNews]);
    const { opening, runs } = start;
    return (
      <>
        <div data-testid="playing">
          {JSON.stringify({ kept: watchable?.kept ?? null, seconds, from: opening.at, loop: page.part, runs })}
        </div>
        {page.top?.title}
        {page.top?.after}
        {page.under?.node}
      </>
    );
  },
}));

const clip = {
  id: 'shared',
  addedAt: 1,
  filmedMs: null,
  durationMs: 90000,
  width: 720,
  height: 1280,
  bytes: 5120,
  project: null,
  outcome: null,
};
const props = {
  clip,
  archive: { current: () => true } as unknown as Archive,
  focused: true,
  back: vi.fn(),
  onAdded: vi.fn(),
  onReview: vi.fn(),
};
const breaks = [
  { before: 12000, at: 20000, after: 28000 },
  { before: 46000, at: 50000, after: 54000 },
];
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name: 'turns.' + name });
const tap = (name: string) => fireEvent.click(button(name));
/** What plays: the part of the recording, and the moments of that part that go over and over. */
const preview = () => JSON.parse(screen.getByTestId('playing').textContent ?? '');
const scan = vi.mocked(readTurns);
const copy = vi.mocked(copyTurns);
const open = async () => {
  const page = render(<ReviewTurns {...props} />);
  await screen.findByTestId('playing');
  await waitFor(() => expect(button('split').disabled).toBe(!phone.playable));
  return page;
};

beforeEach(() => {
  vi.clearAllMocks();
  phone.playable = true;
  phone.reduced = false;
  phone.wrongTimeline = false;
  scan.mockResolvedValue({ breaks });
  copy.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('check and split a shared recording', () => {
  it('opens a batch suggestion for editing without reading the movie again', async () => {
    render(<ReviewTurns {...props} suggestions={{ breaks: [{ at: 20000, before: 12000, after: 28000 }] }} />);
    await screen.findByTestId('playing');
    expect(scan).not.toHaveBeenCalled();
    expect(preview().seconds).toBe(20);
    tap('join');
    expect(preview().seconds).toBe(90);
    tap('reset');
    expect(preview().seconds).toBe(20);
    expect(copy).not.toHaveBeenCalled();
  });

  it('is called what the menu calls it, and goes on to the edge of the screen under its buttons', async () => {
    const { container } = await open();
    expect(container.textContent).toContain('turns.find');
    const [[, box], [, content]] = JSON.parse(screen.getByTestId('turn-tools').dataset.styles ?? '');
    // The strip at the bottom of this phone is 34, and nothing to press is in it.
    expect([box.marginBottom, content.paddingBottom]).toEqual([-34, 50]);
  });

  it('starts near a reach without changing the full clip or selecting it', async () => {
    await open();
    expect(preview()).toEqual({ kept: { start: 0, end: 20 }, seconds: 20, from: 7, loop: null, runs: true });
    expect(screen.getByText('turns.previewHint')).toBeDefined();
    expect(button('copy 0').disabled).toBe(true);
    tap('next');
    expect(preview()).toEqual({ kept: { start: 20, end: 50 }, seconds: 30, from: 6.5, loop: null, runs: true });
    tap('select');
    tap('preview');
    expect(preview()).toMatchObject({ from: 0, loop: null });
    expect(screen.getByText('turns.found')).toBeDefined();
    tap('next');
    expect(preview()).toMatchObject({ from: 2.5, loop: null });
    tap('previous');
    expect(preview()).toMatchObject({ from: 6.5 });
    tap('copy 1');
    expect(copy.mock.calls[0][2]).toEqual([{ startMs: 20000, endMs: 50000 }]);
  });

  it('keeps reduced-motion previews paused and starts over after leaving a loop', async () => {
    phone.reduced = true;
    await open();
    expect(preview()).toMatchObject({ from: 7, runs: false });
    tap('after');
    expect(preview()).toMatchObject({ from: 6.75, loop: [6.75, 9.25], runs: false });
    expect(screen.queryByText('turns.previewHint')).toBeNull();
    tap('preview');
    expect(preview()).toMatchObject({ from: 0, loop: null, runs: false });
    expect(copy).not.toHaveBeenCalled();
  });

  it('splits at the playhead without adding the opening offset and resets to scanned cues', async () => {
    await open();
    tap('next');
    expect(preview().from).toBe(6.5);
    phone.at.mockReturnValueOnce(0.2);
    tap('split');
    expect(preview()).toMatchObject({ from: 0.2, runs: false });
    expect(screen.queryByText('turns.previewHint')).toBeNull();
    phone.at.mockReturnValueOnce(8.5);
    tap('split');
    expect(preview()).toMatchObject({ kept: { start: 20, end: 28.5 }, from: 0 });
    tap('next');
    expect(preview()).toMatchObject({ kept: { start: 28.5, end: 50 }, from: 0 });
    tap('reset');
    expect(preview()).toMatchObject({ kept: { start: 0, end: 20 }, from: 7 });
  });

  it('shows either side of the same break and copies only the chosen full part', async () => {
    await open();
    expect(button('copy 0').disabled).toBe(true);
    const before = { kept: { start: 0, end: 20 }, seconds: 20, from: 10.75, loop: [10.75, 13.25], runs: true };
    tap('before');
    expect(preview()).toEqual(before);
    tap('after');
    // The seconds of the part, which starts at 20.
    expect(preview()).toEqual({
      kept: { start: 20, end: 50 },
      seconds: 30,
      from: 6.75,
      loop: [6.75, 9.25],
      runs: true,
    });
    tap('before');
    expect(preview()).toEqual(before);
    tap('next');
    tap('select');
    tap('copy 1');
    await waitFor(() => expect(props.onReview).toHaveBeenCalledTimes(1));
    expect(copy.mock.calls[0][2]).toEqual([{ startMs: 20000, endMs: 50000 }]);
  });

  it('invalidates the selection when a join or reset changes its boundaries', async () => {
    await open();
    tap('select');
    tap('join');
    expect(preview()).toMatchObject({ kept: { start: 0, end: 50 }, from: 0, loop: null });
    expect(button('copy 0').disabled).toBe(true);
    tap('select');
    tap('reset');
    expect(preview()).toMatchObject({ kept: { start: 0, end: 20 }, loop: null });
    expect(button('copy 0').disabled).toBe(true);
    expect(copy).not.toHaveBeenCalled();
  });

  it('offers manual cuts even when the climbers change quickly without a pause', async () => {
    scan.mockResolvedValueOnce({ breaks: [] });
    await open();
    expect(screen.getByText('turns.none')).toBeDefined();
    expect(preview()).toEqual({ kept: null, seconds: 90, from: 0, loop: null, runs: false });
    phone.at.mockReturnValueOnce(0.2);
    tap('split');
    expect(screen.getByText('turns.short')).toBeDefined();
    // It stands where they tried, to go on from there.
    expect(preview()).toMatchObject({ from: 0.2, runs: false });
    tap('split');
    expect(preview()).toMatchObject({ kept: { start: 0, end: 8.5 }, from: 0 });
    tap('next');
    expect(preview()).toMatchObject({ kept: { start: 8.5, end: 90 }, from: 0 });
    // From the start of this part, and not of the recording.
    tap('split');
    expect(preview()).toMatchObject({ kept: { start: 8.5, end: 17 } });
    expect(copy).not.toHaveBeenCalled();
  });

  it.each(['individual', 'batch'])(
    'previews and copies the last %s suggestion to the verified movie end',
    async (mode) => {
      const reading = { breaks, openedMs: 60_000 };
      if (mode === 'individual') {
        scan.mockResolvedValueOnce(reading);
      }
      const linked = { ...clip, link: 'here' as const, sourceRevision: 2 };
      render(<ReviewTurns {...props} clip={linked} suggestions={mode === 'batch' ? reading : undefined} />);
      await screen.findByTestId('playing');
      await waitFor(() => expect(button('split').disabled).toBe(false));
      tap('next');
      tap('next');
      expect(preview()).toMatchObject({ kept: { start: 50, end: 60 }, seconds: 10 });
      tap('select');
      tap('copy 1');
      await waitFor(() => expect(props.onReview).toHaveBeenCalledOnce());
      expect(scan).toHaveBeenCalledTimes(mode === 'batch' ? 0 : 1);
      expect(copy.mock.calls[0][1]).toEqual({ ...linked, openedMs: 60_000 });
      expect(copy.mock.calls[0][2]).toEqual([{ startMs: 50_000, endMs: 60_000 }]);
    },
  );

  it('uses the opened duration for manual splits too', async () => {
    scan.mockResolvedValueOnce({ breaks: [], openedMs: 90_050 });
    await open();
    expect(preview()).toMatchObject({ seconds: 90.05 });
    tap('split');
    tap('next');
    expect(preview()).toMatchObject({ kept: { start: 8.5, end: 90.05 } });
  });

  it('disables editing and copying if Photos reopens a different timeline', async () => {
    const page = await open();
    tap('select');
    phone.wrongTimeline = true;
    page.rerender(<ReviewTurns {...props} />);
    expect(button('copy 1').disabled).toBe(true);
    expect(button('selected').disabled).toBe(true);
    expect(button('split').disabled).toBe(true);
    tap('copy 1');
    expect(copy).not.toHaveBeenCalled();
  });

  it('leaves a retry after cooling if a manual cut would use the wrong length', async () => {
    phone.wrongTimeline = true;
    scan.mockResolvedValueOnce({ breaks: 'cooling' });
    render(<ReviewTurns {...props} />);
    await screen.findByTestId('playing');
    expect(button('split').disabled).toBe(true);
    phone.wrongTimeline = false;
    tap('retry');
    await screen.findByText('turns.part 1 3');
    await waitFor(() => expect(button('split').disabled).toBe(false));
  });

  it('explains the minimum when a verified normal-speed video cannot contain two clips', async () => {
    scan.mockResolvedValueOnce({ breaks: 'failed', openedMs: 1999 });
    render(<ReviewTurns {...props} />);
    await screen.findByText('turns.short');
    expect(screen.queryByTestId('turn-split')).toBeNull();
    expect(screen.queryByText('turns.manual')).toBeNull();
  });

  it('waits for the decoder and permits a fresh scan after cooling', async () => {
    phone.playable = false;
    scan.mockResolvedValueOnce({ breaks: 'cooling' });
    await open();
    expect(screen.getByText('turns.cooling')).toBeDefined();
    expect(button('split').disabled).toBe(true);
    phone.playable = true;
    tap('retry');
    await screen.findByText('turns.part 1 3');
    await waitFor(() => expect(button('split').disabled).toBe(false));
  });

  it('stops a scan on exit and never copies anything by default', async () => {
    scan.mockReturnValueOnce(new Promise<never>(() => {}));
    const { unmount } = render(<ReviewTurns {...props} />);
    const signal = scan.mock.calls[0][2];
    fireEvent.click(await screen.findByRole('button', { name: 'stop' }));
    expect(signal.aborted).toBe(true);
    expect(props.back).toHaveBeenCalledOnce();
    unmount();
    expect(copy).not.toHaveBeenCalled();
  });

  it('cancels an export in the background without navigating away', async () => {
    copy.mockImplementationOnce(
      (_archive, _clip, _parts, signal) => new Promise((resolve) => signal.addEventListener('abort', () => resolve())),
    );
    await open();
    tap('select');
    tap('copy 1');
    expect(await screen.findByText('longTasks.addingClips')).toBeDefined();
    await act(async () => phone.change('background'));
    expect(copy.mock.calls[0][3].aborted).toBe(true);
    expect(props.onReview).not.toHaveBeenCalled();
    expect(button('copy 1').disabled).toBe(false);
  });

  it('retains a completed copy and retries only the part that failed', async () => {
    copy.mockImplementationOnce(async (_archive, _clip, parts, _signal, saved) => {
      saved(parts[0], { ...clip, id: 'first' });
      throw new Error('space');
    });
    await open();
    tap('select');
    tap('next');
    tap('select');
    tap('copy 2');
    await screen.findByText('turns.copyFailed');
    expect(props.onAdded).toHaveBeenCalledOnce();
    expect(props.onReview).not.toHaveBeenCalled();
    tap('review');
    expect(props.onReview).toHaveBeenCalledOnce();
    props.onReview.mockClear();
    tap('previous');
    expect(button('copied').disabled).toBe(true);
    tap('copy 1');
    await waitFor(() => expect(props.onReview).toHaveBeenCalledOnce());
    expect(copy.mock.calls[1][2]).toEqual([{ startMs: 20000, endMs: 50000 }]);
  });
});
