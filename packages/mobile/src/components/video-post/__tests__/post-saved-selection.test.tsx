// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Attempt } from '../../../lib/attempts/types';
import {
  agree,
  archive,
  barTitle,
  batch,
  clip,
  lists,
  onClose,
  onward,
  open,
  page,
  phone,
  result,
  tap,
  trim,
} from './post-several-harness';
import { router } from 'expo-router';
import { versionText } from '../../../lib/attempts/__tests__/linked-phone';
import { LibraryItem } from '../../../lib/attempts/link-version';
import { NAMED_BOARD } from '../../../dev/fixtures/videos';
import PostSeveral from '../PostSeveral';
import { openPostSends, videoDraft } from '../open-post-video';

vi.mock('expo-crypto', () => ({ randomUUID: () => 'batch-draft' }));
vi.mock('../../../lib/see-through-screen', () => ({ postScreenOpens: vi.fn() }));
vi.mock('../../CardActionRow', async () => (await import('./fake-native')).controls.CardActionRow);

const first = clip('a', { tickUuid: 'log-a' });
const later = { ...first, id: 'later', recordedAt: first.recordedAt + 1 };
const another = clip('b', { tickUuid: 'log-b' });

beforeEach(() => {
  phone.known = ['a', 'b'];
  Object.assign(router, { push: vi.fn() });
});

/** Archive changes between tapping Post after an import and loading the draft. */
async function fromReceipt(saved: Attempt[], loaded: Attempt[]) {
  openPostSends(archive, saved, 'saved');
  expect(router.push).toHaveBeenCalledExactlyOnceWith({ pathname: '/post-video', params: { id: 'batch-draft' } });
  const draft = videoDraft('batch-draft');
  if (!draft || !('several' in draft)) {
    throw new Error('Missing saved selection');
  }
  phone.clips = loaded;
  render(<PostSeveral id="batch-draft" several={draft.several} onClose={onClose} />);
  await act(async () => {});
}

it('opens the older take for approval if the newest disappeared before the editor opened', async () => {
  await fromReceipt([first, later, another], [first, another]);
  expect(phone.choose).not.toHaveBeenCalled();
  expect(phone.add).not.toHaveBeenCalled();
  expect(page()).toBe('Mountain a');
  await agree();
  await tap('Post 2');
  expect(batch().selected.map(({ attempt }) => attempt.id)).toEqual(['a', 'b']);
});

it('keeps the original first choice on the short path when the older take disappears', async () => {
  await fromReceipt([first, later, another], [{ ...later }, another]);
  expect(page()).toBeNull();
  await tap('Post 2');
  expect(batch().selected.map(({ attempt }) => attempt.id)).toEqual(['later', 'b']);
});

it.each([
  ['trim', { startMs: 3000 }],
  ['cover', { coverMs: 3500 }],
  ['crop', { crop: { focusX: 0.2, focusY: 0.5 } }],
  ['angle', { angle: 40 }],
  ['mirror', { isMirror: true }],
  ['log', { tickUuid: 'different' }],
] as const)('opens a saved send if its %s changed before the editor opened', async (_, change) => {
  await fromReceipt([first], [{ ...first, ...change }]);
  expect(phone.choose).not.toHaveBeenCalled();
  expect(phone.add).not.toHaveBeenCalled();
  expect(page()).toBe('Mountain a');
});

it('opens a replacement Photos item with the same trim and metadata', async () => {
  const linked = clip('a', {
    tickUuid: 'log-a',
    link: 'here',
    isKept: true,
    version: versionText(),
    libraryItem: new LibraryItem('original'),
  });
  await fromReceipt([linked], [{ ...linked, libraryItem: new LibraryItem('replacement') }]);
  expect(phone.choose).not.toHaveBeenCalled();
  expect(page()).toBe('Mountain a');
});

it('can leave out the older take when the newest is now an attempt', async () => {
  await fromReceipt([first, later, another], [first, { ...later, outcome: 'try' }, another]);
  expect(phone.choose).not.toHaveBeenCalled();
  expect(page()).toBe('Mountain a');
  await tap('Leave this one out');
  await tap('Post');
  expect(batch().selected.map(({ attempt }) => attempt.id)).toEqual(['b']);
});

it('keeps a finish reminder added while the log was loading', async () => {
  phone.loading = ['a'];
  const review = await open([first, another]);
  phone.loading = [];
  await review.now([{ ...first, checkFinishBeforePost: true }, another]);
  expect(phone.choose).not.toHaveBeenCalled();
  expect(page()).toBe('Mountain a');
  expect(onward()).toBe('It’s my send');
});

it('withdraws a shortcut approval if a crop changes while another send is loading', async () => {
  phone.loading = ['b'];
  const review = await open([first, another]);
  phone.loading = [];
  await review.now([{ ...first, crop: { focusX: 0.3, focusY: 0.5 } }, another]);
  expect(phone.choose).not.toHaveBeenCalled();
  expect(page()).toBe('Mountain a');
  await agree();
  await tap('Post 2');
  expect(batch().selected.map(({ attempt }) => attempt.id)).toEqual(['a', 'b']);
});

it('ignores an answer about a selection that changed with the question on screen', async () => {
  const answer = Promise.withResolvers<'now'>();
  phone.choose.mockReturnValueOnce(answer.promise);
  const review = await open([first, another]);
  await tap('Post 2');
  expect(phone.choose).toHaveBeenCalledOnce();
  await review.now([{ ...first, checkFinishBeforePost: true }, another]);
  await act(async () => answer.resolve('now'));
  expect(phone.add).not.toHaveBeenCalled();
  expect(page()).toBe('Mountain a');
  expect(onward()).toBe('It’s my send');
  await agree();
  await tap('Post 2');
  expect(phone.choose).toHaveBeenCalledTimes(2);
  expect(batch().selected.map(({ attempt }) => attempt.id)).toEqual(['a', 'b']);
});

it('lists a refiled send once without its earlier board or audience', async () => {
  phone.board = NAMED_BOARD;
  const review = await open([first, another]);
  await tap(/^Mountain b/);
  await tap('back');
  await review.now([{ ...first, tickUuid: 'different' }, another]);
  expect(barTitle()).toBe('2 sends');
  expect(result()).toMatch(/^Mountain a Not posted yetMountain b Sent in 4/);
  // Only one of them has a place, so its row needs no name.
  expect(lists()[1]).toBe(
    'Everyone can watchKilter Fullride · BlochausYour video can show the board and gym names. You can change or hide them here.',
  );
});

it('keeps an unsaved trim on screen when an earlier send needs review again', async () => {
  const manual = { ...another, checkFinishBeforePost: true } as const;
  const review = await open([first, manual]);
  await tap('trim it');
  await review.now([{ ...first, checkFinishBeforePost: true }, manual]);
  expect([page(), trim()]).toEqual(['Mountain b', '2000-10000']);
  await tap('It’s my send');
  expect(page()).toBe('Mountain a');
  expect(phone.add).not.toHaveBeenCalled();
});

it('can approve a new angle while the page is open', async () => {
  const review = await open([first]);
  await tap(/^Mountain a/);
  await tap('trim it');
  await review.now([{ ...first, angle: 40 }]);
  expect(trim()).toBe('2000-10000');
  await agree();
  await tap('Post');
  expect(phone.choose).toHaveBeenCalledOnce();
  expect(batch().selected[0].attempt.angle).toBe(40);
  expect(batch().selected[0].edit.trim).toEqual({ startMs: 2000, endMs: 10000 });
});

it('never restarts a check for an excluded video when its earlier crop returns', async () => {
  phone.loading = ['a'];
  const manual = { ...another, checkFinishBeforePost: true } as const;
  const review = await open([first, manual]);
  await review.now([{ ...first, crop: { focusX: 0.3, focusY: 0.5 } }, manual]);
  await tap('Leave this one out');
  phone.loading = [];
  await review.now([first, manual]);
  await agree();
  await tap('Post');
  expect(batch().selected.map(({ attempt }) => attempt.id)).toEqual(['b']);
});

it.each(['reminder', 'failed read'])(
  'rechecks the archive before queueing during a pending refresh (%s)',
  async (change) => {
    const answer = Promise.withResolvers<'now'>();
    phone.choose.mockReturnValueOnce(answer.promise);
    const review = await open([first, another]);
    await tap('Post 2');
    const changed = { ...first, checkFinishBeforePost: true } as const;
    // An unrelated refresh can replace the snapshot while leaving the confirmation valid.
    await review.now([{ ...first }, { ...another }]);
    const rows = vi.spyOn(archive.catalog, 'byIds');
    try {
      if (change === 'reminder') {
        rows.mockResolvedValueOnce([changed, another]);
      } else {
        rows.mockRejectedValueOnce(new Error('archive unavailable'));
      }
      await act(async () => answer.resolve('now'));
      expect(phone.add).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      expect(rows).toHaveBeenCalledExactlyOnceWith(['a', 'b']);
      expect(page()).toBeNull();
      expect(screen.queryByRole('button', { name: /^Mountain a/ })).toBeNull();
      rows.mockResolvedValueOnce([changed, another]);
      await tap('Post 2');
      expect(phone.add).not.toHaveBeenCalled();
      await review.now([changed, another]);
      expect(page()).toBe('Mountain a');
      expect(onward()).toBe('It’s my send');
    } finally {
      rows.mockRestore();
    }
  },
);

it('keeps the list closed to edits while verifying an answer', async () => {
  const pending = Promise.withResolvers<Attempt[]>();
  const rows = vi.spyOn(archive.catalog, 'byIds').mockReturnValueOnce(pending.promise);
  try {
    await open([first, another]);
    await tap('Post 2');
    expect(rows).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: /^Mountain a/ })).toBeNull();
    expect(phone.add).not.toHaveBeenCalled();
    await act(async () => pending.resolve([first, another]));
    expect(batch().selected.map(({ attempt }) => attempt.id)).toEqual(['a', 'b']);
  } finally {
    rows.mockRestore();
  }
});

it('opens the new crop rather than the old one after a delayed archive refresh', async () => {
  const landscape = { ...first, width: 1920, height: 1080, crop: { focusX: 0.2, focusY: 0.5 } };
  const reframed = { ...landscape, crop: { focusX: 0.8, focusY: 0.5 } };
  const rows = vi.spyOn(archive.catalog, 'byIds').mockResolvedValueOnce([reframed]);
  try {
    const review = await open([landscape]);
    await tap('Post');
    expect(phone.add).not.toHaveBeenCalled();
    expect(page()).toBeNull();
    await review.now([reframed]);
    expect(page()).toBe('Mountain a');
    await agree();
    await tap('Post');
    expect(batch().selected[0].edit.layout?.focusX).toBe(0.8);
  } finally {
    rows.mockRestore();
  }
});

it('keeps an already approved trim when the log changes after going back', async () => {
  const left = { ...first, checkFinishBeforePost: true } as const;
  const right = { ...another, checkFinishBeforePost: true } as const;
  const review = await open([left, right]);
  await tap('trim it');
  await tap('It’s my send');
  await tap('back');
  await review.now([{ ...left, angle: 40 }, right]);
  expect(trim()).toBe('2000-10000');
  await agree();
  await tap('Post 2');
  expect(batch().selected[0].edit.trim).toEqual({ startMs: 2000, endMs: 10000 });
});

it('allows reviewing a missing log once a failed read has refreshed', async () => {
  const rows = vi.spyOn(archive.catalog, 'byIds').mockRejectedValueOnce(new Error('locked'));
  try {
    const review = await open([first]);
    await tap('Post');
    expect(phone.add).not.toHaveBeenCalled();
    phone.gone = ['log-a'];
    await review.now([{ ...first }]);
    expect(page()).toBe('Mountain a');
    expect(phone.add).not.toHaveBeenCalled();
  } finally {
    rows.mockRestore();
  }
});
