// @vitest-environment jsdom
// Finding the tries in one long video as a long-running task. Without the `long-tasks` flag it is in
// review-turns.test.tsx, where the editor is as well.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type ComponentProps, type ReactNode, useEffect } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../task-progress/TellMeRow', () => ({ TellMeRow: () => null }));
vi.mock('../../../lib/long-tasks/long-tasks-flag', () => ({ isLongTasksOn: () => true }));
vi.mock('react-native', async () => ({
  ...(await import('../../video-post/__tests__/fake-native')).reactNative,
}));
vi.mock('react-native-reanimated', async () => ({
  ...(await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
  withRepeat: (target: unknown) => target,
  useReducedMotion: () => false,
  default: { View: (await import('../../video-post/__tests__/fake-native')).Box },
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-keep-awake-while', () => ({ useKeepAwakeWhile: () => {} }));
vi.mock('../../../hooks/use-reduce-motion', () => ({ useReduceMotion: () => false }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../../lib/attempts/read-ending', () => ({ readTurns: vi.fn() }));
vi.mock('../../../lib/attempts/copy-turns', () => ({ copyTurns: vi.fn() }));
vi.mock('../../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => <span>{children}</span> }));
vi.mock('../../Button', () => ({ Button: ({ title }: { title: string }) => <button>{title}</button> }));
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({ leading }: { leading: { kind: string; onPress: () => void } }) => (
    <button onClick={leading.onPress}>{leading.kind}</button>
  ),
}));
vi.mock('../AttemptStill', () => ({
  AttemptStill: ({ attempt }: { attempt: { id: string } }) => <i data-testid={`still-${attempt.id}`} />,
}));
vi.mock('../../your-videos/use-sorting-source', () => ({
  useSortingSource: () => ({ size: null, still: null, watchable: {}, notice: null }),
}));
type TurnParts = { onCopy: () => void; onRetry: () => void };
vi.mock('../TurnTools', () => ({
  useTurnParts: ({ onCopy, onRetry }: TurnParts) => ({
    under: {
      node: (
        <>
          <button onClick={onCopy}>copy</button>
          <button onClick={onRetry}>retry</button>
        </>
      ),
    },
  }),
}));
const parts = vi.hoisted(() => [
  { startMs: 0, endMs: 20_000 },
  { startMs: 20_000, endMs: 50_000 },
]);
vi.mock('../use-turn-cuts', () => ({ useTurnCuts: () => ({ hasCuts: true, kept: null, chosen: parts, version: 1 }) }));
vi.mock('../../your-videos/ClipPage', () => ({
  ClipPage({ page, onNews }: { page: { under: { node: ReactNode } }; onNews: (news: string) => void }) {
    useEffect(() => onNews('loaded'), [onNews]);
    return <div data-testid="editor">{page.under.node}</div>;
  },
}));

import { copyTurns } from '../../../lib/attempts/copy-turns';
import { readTurns, type TurnScan } from '../../../lib/attempts/read-ending';
import type { ReviewClip } from '../../../lib/attempts/review';
import type { Archive } from '../../../lib/attempts/use-archive';
import { longTasks } from '../../../lib/long-tasks/registry';
import { ReviewTurns } from '../ReviewTurns';

const scan = vi.mocked(readTurns);
const copy = vi.mocked(copyTurns);
const back = vi.fn();
const onReview = vi.fn();
const props: ComponentProps<typeof ReviewTurns> = {
  clip: { id: 'long', durationMs: 90_000 } as ReviewClip,
  archive: { owner: 'alex', current: () => true } as unknown as Archive,
  focused: true,
  back,
  onAdded: () => {},
  onReview,
};
const SCAN = 'find-tries:long';
const COPY = 'find-tries:long:clips';
const settled = () => act(async () => {});
const tap = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await settled();
};
const open = async () => {
  render(<ReviewTurns {...props} />);
  await screen.findByTestId('still-long');
};

beforeEach(() => {
  vi.clearAllMocks();
  longTasks.setOwner('alex');
});
afterEach(cleanup);

it('shows the video while it looks, with no number, and Cancel in the bar', async () => {
  scan.mockReturnValue(new Promise<never>(() => {}));
  await open();
  const { body } = document;
  expect(body.textContent).toContain('Looking for breaks between attempts');
  expect(body.textContent).toContain('Keep Boardsesh open until this finishes.');
  expect(body.textContent).not.toMatch(/\d/);
  expect(screen.getAllByRole('button')).toHaveLength(1);
  expect(longTasks.get(SCAN)).toMatchObject({ owner: 'alex', progress: { type: 'unknown' }, state: { is: 'running' } });
  await tap('cancel');
  expect([scan.mock.calls[0][2].aborted, back.mock.calls.length]).toEqual([true, 1]);
});

it('is done when the editor opens, and gone with it', async () => {
  const reading = Promise.withResolvers<TurnScan>();
  scan.mockReturnValue(reading.promise);
  await open();
  await act(async () => reading.resolve({ breaks: [] }));
  expect([screen.queryByTestId('editor') !== null, longTasks.get(SCAN)?.state.is]).toEqual([true, 'done']);
  cleanup();
  expect(longTasks.ids()).toEqual([]);
});

it('offers Try again on the row after it failed, which looks again', async () => {
  scan.mockResolvedValueOnce({ breaks: 'cooling' }).mockReturnValue(new Promise<never>(() => {}));
  render(<ReviewTurns {...props} />);
  await screen.findByTestId('editor');
  expect(longTasks.get(SCAN)?.state).toMatchObject({ is: 'failed', isRetryable: true });
  await act(async () => longTasks.actions(SCAN).retry?.());
  expect([scan.mock.calls.length, longTasks.get(SCAN)?.state.is]).toEqual([2, 'running']);
});

it('counts the clips it adds, ends full, and goes on to sorting them', async () => {
  const added: (() => void)[] = [];
  copy.mockImplementation(async (_archive, clip, wanted, _signal, onCopied) => {
    for (const part of wanted) {
      await new Promise<void>((resolve) => added.push(resolve));
      onCopied(part, clip as ReviewClip);
    }
  });
  // From the pass over several videos: this one was never read here, so only the clips have a row.
  render(<ReviewTurns {...props} suggestions={{ breaks: [] }} />);
  expect(longTasks.ids()).toEqual([]);
  await tap('copy');
  await screen.findByText('0 of 2');
  expect(longTasks.get(COPY)?.progress).toMatchObject({ done: 0, total: 2 });
  await act(async () => added[0]());
  await act(async () => added[1]());
  expect([longTasks.get(COPY)?.state.is, onReview.mock.calls.length]).toEqual(['done', 0]);
  await vi.waitFor(() => expect(onReview).toHaveBeenCalledOnce(), { timeout: 2_000 });
});

it('stops adding clips and stays in the editor', async () => {
  copy.mockImplementation(
    (_archive, _clip, _parts, signal) => new Promise((resolve) => signal.addEventListener('abort', () => resolve())),
  );
  render(<ReviewTurns {...props} suggestions={{ breaks: [] }} />);
  await tap('copy');
  await screen.findByTestId('still-long');
  await tap('cancel');
  expect([screen.queryByTestId('editor') !== null, onReview.mock.calls.length]).toEqual([true, 0]);
  expect(longTasks.ids()).toEqual([]);
});

it('stays in the editor after a Cancel in the moment that all of them are added', async () => {
  copy.mockImplementation(async (_archive, clip, wanted, _signal, onCopied) =>
    wanted.forEach((part) => onCopied(part, clip as ReviewClip)),
  );
  render(<ReviewTurns {...props} suggestions={{ breaks: [] }} />);
  await tap('copy');
  expect(longTasks.get(COPY)?.state.is).toBe('done');
  await tap('cancel');
  expect([screen.queryByTestId('editor') !== null, onReview.mock.calls.length]).toEqual([true, 0]);
});
