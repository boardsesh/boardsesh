// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fakeOpenings } from '../../../lib/attempts/__tests__/fake-opening';
import { comparison } from '../../../lib/video-compare/__tests__/comparison-fixture';
import type { Comparison } from '../../../lib/video-compare/comparison';
import type { OpenedComparison } from '../SavedCompare';

const phone = vi.hoisted(() => ({
  archive: {} as Record<string, unknown>,
  shown: vi.fn<(opened: OpenedComparison) => void>(),
  /** A picked copy that the phone cleared. */
  cleared: '',
  lacksOther: false,
  update: vi.fn<(saved: Comparison) => Promise<void>>(),
  mayFetch: vi.fn<() => Promise<boolean>>(),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, fields?: object) => [key, ...Object.values(fields ?? {})].join(' ') }),
}));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchive: () => phone.archive }));
vi.mock('../../../lib/video-compare/comparison-store', () => ({
  updateComparison: phone.update,
  videoUri: ({ file }: { file: string }) => (file === phone.cleared ? null : file),
}));
vi.mock('../use-compare-tries-on', () => ({ useCompareTriesOn: () => true }));
type ShownProps = OpenedComparison & { stuck?: ReactNode; lacksOther: boolean };
vi.mock('../SavedCompare', () => ({
  SavedCompare: ({ comparison: saved, sources, stuck, lacksOther }: ShownProps) => {
    phone.lacksOther = lacksOther;
    phone.shown({ comparison: saved, sources });
    return stuck ?? <p>{sources ? 'both play' : 'missing'}</p>;
  },
}));
vi.mock('../../attempts/use-may-fetch', () => ({ useMayFetch: () => phone.mayFetch }));
vi.mock('../../attempts/AttemptStill', () => ({ AttemptStill: () => <i /> }));
vi.mock('../../attempts/CantPlay', () => ({
  CantPlay: ({ attempt, code, again }: { attempt: { id: string }; code: string; again: () => void }) => (
    <button onClick={again}>{[attempt.id, code].join(' ')}</button>
  ),
}));
vi.mock('../ComparePage', () => ({
  ComparePage: () => null,
  ComparePageText: () => null,
  CompareGetting: ({ words, onCancel }: { words: string; onCancel?: () => void }) => (
    <button onClick={onCancel}>{words}</button>
  ),
}));

import BorrowedCompare from '../BorrowedCompare';

const version = (edited: boolean) =>
  JSON.stringify({ durationMs: 20_000, width: 1080, height: 1920, edited, editedAtMs: null, bytes: null });
function saved() {
  const { videos, ...rest } = comparison();
  return {
    ...rest,
    videos: {
      a: { ...videos.a, file: '', attempt: { id: 'mine', startMs: 0, version: version(false) } },
      b: { ...videos.b, file: '', attempt: { id: 'other', startMs: 0 } },
    },
  };
}
const onClose = vi.fn();
const now = new Map<string, object>();
const latest = vi.fn();
let openings: ReturnType<typeof fakeOpenings>;
const settled = () => act(async () => {});
const open = (opened: Comparison = saved()) =>
  render(<BorrowedCompare comparison={opened} startLiningUp={false} onClose={onClose} onPicked={() => {}} />);
beforeEach(() => {
  vi.resetAllMocks();
  phone.update.mockResolvedValue(undefined);
  phone.mayFetch.mockResolvedValue(true);
  openings = fakeOpenings();
  now.clear();
  now.set('mine', { id: 'mine', link: 'here', version: version(false) });
  // A file in Boardsesh.
  now.set('other', { id: 'other' });
  latest.mockImplementation(async (id: string) => now.get(id));
  phone.archive = {
    owner: 'me',
    current: () => true,
    openVideo: openings.openVideo,
    links: { latest },
    run: (work: () => unknown) => work(),
    catalog: { byIds: async ([id]: string[]) => [now.get(id)] },
  };
});
afterEach(cleanup);

it('gets both one after the other, says how far iCloud is and holds them until it closes', async () => {
  const opened = saved();
  const { unmount } = open(opened);
  expect(screen.getByText('offer.getting')).toBeTruthy();
  expect(openings.asked.map(({ id, network }) => [id, network])).toEqual([['mine', false]]);
  act(() => openings.asked[0].progress(0.426));
  fireEvent.click(screen.getByText('linked.fetching 42'));
  expect(onClose).toHaveBeenCalledOnce();
  act(() => openings.asked[0].opens('mine.mov'));
  await settled();
  act(() => openings.asked[1].opens('other.mov'));
  await settled();
  expect(phone.shown).toHaveBeenLastCalledWith({ comparison: opened, sources: { a: 'mine.mov', b: 'other.mov' } });
  expect(phone.update).not.toHaveBeenCalled();
  expect(openings.asked[0].release).not.toHaveBeenCalled();
  unmount();
  expect(openings.asked.every(({ release }) => release.mock.calls.length === 1)).toBe(true);
});

it('starts the moves again when one was edited in their photos, and saves that', async () => {
  now.set('mine', {
    id: 'mine',
    link: 'here',
    version: version(true),
    startMs: 0,
    endMs: 9_000,
    width: 1080,
    height: 1920,
    bytes: 1,
  });
  open();
  act(() => openings.asked[0].opens('before.mov'));
  await settled();
  act(() => openings.asked[1].opens('mine.mov'));
  await settled();
  act(() => openings.asked[2].opens('other.mov'));
  await settled();
  const [[{ comparison: shown }]] = phone.shown.mock.calls;
  expect(shown).toMatchObject({ moves: [], videos: { a: { seconds: 9, attempt: { version: version(true) } } } });
  expect(phone.update).toHaveBeenCalledWith(shown);
});

it('says so when one is out of reach, and lets go of the other', async () => {
  const { unmount } = open();
  act(() => openings.asked[0].opens('mine.mov'));
  await settled();
  act(() => openings.asked[1].fails('gone'));
  await settled();
  expect(screen.getByText('missing')).toBeTruthy();
  unmount();
  expect(openings.asked[0].release).toHaveBeenCalled();
});

it('says that only the picked one is gone when their own opens, and never when that is gone too', async () => {
  phone.cleared = 'theirs.mp4';
  const { videos, ...rest } = saved();
  const picked: Comparison = { ...rest, videos: { a: videos.a, b: comparison().videos.b } };
  open(picked);
  act(() => openings.asked[0].opens('mine.mov'));
  await settled();
  expect([screen.getByText('missing') !== null, phone.lacksOther]).toEqual([true, true]);
  cleanup();
  now.delete('mine');
  open(picked);
  await act(async () => openings.asked[1].fails('gone'));
  expect([screen.getByText('missing') !== null, phone.lacksOther]).toEqual([true, false]);
});

it('shows which one is out of reach, and opens both again once that is solved', async () => {
  latest.mockResolvedValueOnce({ id: 'mine', link: 'gone' });
  open();
  await act(async () => openings.asked[0].fails('gone'));
  fireEvent.click(screen.getByText('mine gone'));
  await settled();
  act(() => openings.asked[1].opens('mine.mov'));
  await settled();
  act(() => openings.asked[2].opens('other.mov'));
  await settled();
  expect(screen.getByText('both play')).toBeTruthy();
});

it('asks once about mobile data when both are in iCloud', async () => {
  now.set('other', { id: 'other', link: 'here', version: version(false) });
  open();
  await act(async () => openings.asked[0].fails('cloud'));
  act(() => openings.asked[1].opens('mine.mov'));
  await settled();
  await act(async () => openings.asked[2].fails('cloud'));
  act(() => openings.asked[3].opens('other.mov'));
  await settled();
  expect(openings.asked.map(({ network }) => network)).toEqual([false, true, false, true]);
  // The first try of each has nothing left to hold.
  expect(openings.asked[0].release).toHaveBeenCalled();
  expect(phone.mayFetch).toHaveBeenCalledOnce();
  expect(screen.getByText('both play')).toBeTruthy();
});

it('does not fetch over mobile data without a yes, and offers it again', async () => {
  phone.mayFetch.mockResolvedValue(false);
  open();
  await act(async () => openings.asked[0].fails('cloud'));
  expect(openings.asked).toHaveLength(1);
  expect(screen.getByText('mine cloud')).toBeTruthy();
});

it('gets a file from personal storage without a question', async () => {
  open();
  act(() => openings.asked[0].opens('mine.mov'));
  await settled();
  await act(async () => openings.asked[1].fails('cloud'));
  act(() => openings.asked[2].opens('other.mov'));
  await settled();
  expect(phone.mayFetch).not.toHaveBeenCalled();
  expect(phone.update).not.toHaveBeenCalled();
  expect(screen.getByText('both play')).toBeTruthy();
});

it('remembers the version of one that went to their photos after they compared it, and keeps the moves', async () => {
  now.set('other', { id: 'other', link: 'here', version: version(false) });
  const opened = saved();
  open(opened);
  act(() => openings.asked[0].opens('mine.mov'));
  await settled();
  act(() => openings.asked[1].opens('other.mov'));
  await settled();
  const [[{ comparison: shown }]] = phone.shown.mock.calls;
  expect(shown.moves).toEqual(opened.moves);
  expect(shown.videos.b.attempt).toEqual({ id: 'other', startMs: 0, version: version(false) });
  expect(phone.update).toHaveBeenCalledExactlyOnceWith(shown);
});
