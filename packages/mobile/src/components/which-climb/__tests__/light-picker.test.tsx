// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { LitHoldTarget } from '../../../lib/which-climb/lit-holds';
import type { LightGrid } from '../LightGrid';
import LightPicker from '../LightPicker';

const search = vi.hoisted(() => vi.fn());
const readFrame = vi.hoisted(() => vi.fn());
const frameSearch = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/which-climb/moon-frame', () => ({ readMoonFrame: readFrame }));
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock(
  '../../ActivityIndicator',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.ActivityIndicator,
);
vi.mock(
  '../../SegmentedControl',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.SegmentedControl,
);
vi.mock('../../Button', async () => (await import('../../share-video/__tests__/fake-app')).controls.Button);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../use-light-frame', () => ({ useLightFrame: () => ({}) }));
vi.mock('../../../lib/which-climb/lit-holds', () => ({
  litMirrorMap: () => new Map(ids.map((id) => [id, 100 - id])),
  searchLitHolds: search,
  searchMoonFrame: frameSearch,
}));
const ids = [1, 2, 3, 4];
const evidence = [3, 2, 1, 4, 5].map((holdId, index) => ({ holdId, score: 0.99 - index * 0.1 }));
const picks = { ids, evidence: evidence as typeof evidence | undefined };
vi.mock('../LightGrid', () => ({
  LightGrid: ({ children, allowPair, suggestions }: ComponentProps<typeof LightGrid>) =>
    picks.ids.length >= 3 || (allowPair && picks.ids.length === 2)
      ? children(picks.ids, picks.evidence)
      : !picks.ids.length && suggestions?.(evidence),
}));

afterEach(() => {
  cleanup();
  search.mockReset();
  readFrame.mockReset();
  frameSearch.mockReset();
  Object.assign(picks, { ids, evidence });
});

function picker(target: LitHoldTarget, history?: ComponentProps<typeof LightPicker>['history']) {
  const corners: [number, number][] = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ];
  return (
    <LightPicker
      source={{ key: 'local', uri: 'file:///test' }}
      target={target}
      history={history}
      lineUp={{ board: corners, frame: corners }}
      atSeconds={0}
      disabled={false}
      renderClimb={(item) => <p>{item.kind === 'climb' && item.board.isMirror ? 'reflected' : 'original'}</p>}
    />
  );
}

it('keeps frame suggestions separate from marked holds and cancels stale inference', async () => {
  const target = { rows: 12 } as LitHoldTarget;
  picks.ids = [];
  const ranking = { anchors: [1, 2], weights: { 1: 7, 2: 4 } };
  let finish!: (result: typeof ranking) => void;
  readFrame
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce(ranking);
  frameSearch.mockResolvedValue([{ key: 'first', kind: 'climb', board: {} }]);
  const view = render(picker(target));
  await waitFor(() => expect(readFrame).toHaveBeenCalledOnce());
  const signal = readFrame.mock.calls[0][4] as AbortSignal;
  view.rerender(picker(target));
  expect(signal.aborted).toBe(true);
  await act(async () => finish(ranking));
  expect(frameSearch).not.toHaveBeenCalled();
  expect(await screen.findByText(/Possible climbs from this frame/)).toBeTruthy();
  expect(frameSearch).toHaveBeenCalledWith(target, ranking);
  expect(screen.getByText('original')).toBeTruthy();
  expect(screen.queryByText('Same holds')).toBeNull();
  expect(search).not.toHaveBeenCalled();
  picks.ids = [3];
  view.rerender(picker(target));
  expect(screen.queryByText('original')).toBeNull();
});

it('labels the basis for a two-light match and clears it when the history changes', async () => {
  const target = { rows: null } as LitHoldTarget;
  const history = new Map([
    ['mine', { source: 'log' as const, bonus: 3 }],
    ['lit', { source: 'display' as const, bonus: 7 }],
  ]);
  picks.ids = [2, 3];
  picks.evidence = evidence.slice(0, 2);
  search
    .mockResolvedValueOnce(
      [...history.keys()].map((uuid) => ({
        key: uuid,
        kind: 'climb',
        climb: { uuid },
        board: {},
        skippedIds: [],
        missingIds: [5],
      })),
    )
    .mockResolvedValueOnce([]);
  const view = render(picker(target, history));
  expect(await screen.findByText('In your logbook')).toBeTruthy();
  expect(screen.getByText('Lit around the time you filmed')).toBeTruthy();
  expect(search).toHaveBeenCalledWith(target, picks.ids, picks.evidence, 'both', history);
  view.rerender(picker(target, new Map([['other', { source: 'log', bonus: 3 }]])));
  expect(screen.queryByText('In your logbook')).toBeNull();
  expect(await screen.findByText('Add a third hold to search all climbs.')).toBeTruthy();
  view.rerender(picker(target));
  expect(screen.queryByText(/Add a third/)).toBeNull();
});

it('starts on both sides and keeps labels and signals in filmed coordinates when switching', async () => {
  const target = { rows: null } as LitHoldTarget;
  const match = { key: 'candidate', kind: 'climb', board: {}, exact: false };
  search
    .mockResolvedValueOnce([{ ...match, skippedIds: [4], missingIds: [5] }])
    .mockResolvedValueOnce([{ ...match, board: { isMirror: true }, skippedIds: [1, 4], missingIds: [5] }])
    .mockResolvedValueOnce([{ ...match, skippedIds: [], missingIds: [] }]);
  render(picker(target));
  expect(await screen.findByText('Leaves out #4')).toBeTruthy();
  expect(screen.getByText('Also uses #5')).toBeTruthy();
  expect(screen.queryByText('Same holds')).toBeNull();
  expect(search).toHaveBeenCalledWith(target, ids, evidence, 'both', undefined);
  expect(screen.getByRole('radio', { name: 'Both' }).getAttribute('aria-checked')).toBe('true');
  fireEvent.click(screen.getByRole('radio', { name: 'Mirrored' }));
  expect(await screen.findByText('Leaves out #1, #4')).toBeTruthy();
  expect(screen.getByText('Also uses #5')).toBeTruthy();
  expect(screen.getByText('reflected')).toBeTruthy();
  expect(search).toHaveBeenLastCalledWith(target, ids, evidence, 'mirrored', undefined);
  fireEvent.click(screen.getByRole('radio', { name: 'As filmed' }));
  expect(await screen.findByText('original')).toBeTruthy();
  expect(search).toHaveBeenLastCalledWith(target, ids, evidence, 'filmed', undefined);
});

it('keeps an explicit direction while replacing a third ring and undoing both edits', async () => {
  const target = { rows: null } as LitHoldTarget;
  picks.ids = [1, 2, 3];
  search.mockResolvedValue([]);
  const { rerender } = render(picker(target));
  fireEvent.click(screen.getByRole('radio', { name: 'Mirrored' }));
  const update = (marked: number[], automatic = false) => {
    picks.ids = marked;
    picks.evidence = automatic ? evidence : undefined;
    rerender(picker(target));
  };
  update([1, 2]);
  expect(screen.queryByRole('radio')).toBeNull();
  update([1, 2, 4]);
  expect(await screen.findByText(/No matches/)).toBeTruthy();
  expect(search).toHaveBeenLastCalledWith(target, [1, 2, 4], undefined, 'mirrored', undefined);
  update([1, 2]);
  update([1, 2, 3], true);
  expect(screen.getByRole('radio', { name: 'Mirrored' }).getAttribute('aria-checked')).toBe('true');
  expect(await screen.findByText(/No matches/)).toBeTruthy();
  expect(search).toHaveBeenLastCalledWith(target, [1, 2, 3], evidence, 'mirrored', undefined);
});
