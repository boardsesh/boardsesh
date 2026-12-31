// @vitest-environment jsdom
import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Attempt } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';
import { sendsByClimb } from '../../../lib/video-post/send-selection';
import { archive, batch, clip, onClose, page, phone, tap } from './post-several-harness';
import { useSavedClips } from '../../attempts/use-saved-clips';
import { SessionPostOffer } from '../SessionPostOffer';
import PostSeveral from '../PostSeveral';
import { native, styleOf } from './fake-native';

const { launch, candidates } = vi.hoisted(() => ({
  launch: vi.fn(),
  candidates: vi.fn<(db: object, session: object) => Promise<string[]>>(),
}));
vi.mock('../open-post-video', () => ({ openSessionPosts: launch, dropVideoDraft: vi.fn() }));
vi.mock('../../../lib/attempts/session-videos', () => ({ sessionSendIds: candidates }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress, style }: { title: string; onPress: () => void; style?: object }) => (
    <button data-fills={Boolean(style)} onClick={onPress}>
      {title}
    </button>
  ),
}));

const session = { id: 'session', startedAt: 1, endedAt: 2000 };
const byIds = vi.fn<(ids: readonly string[]) => Promise<Attempt[]>>();
const owner = {
  owner: archive.owner,
  key: archive.key,
  current: () => archive.current(),
  uri: (id: string) => archive.uri(id),
  films: archive.films,
  update: archive.update.bind(archive),
  run: (work: () => Promise<unknown>) => work(),
  catalog: { db: {}, byIds },
} as unknown as Archive;
const offer = (onOpen?: () => void) => <SessionPostOffer archive={owner} session={session} onOpen={onOpen} />;
const editor = () => (
  <PostSeveral id="draft" several={{ archive: owner, surface: 'saved', session }} onClose={onClose} />
);
const choose = 'Choose sends to post';

beforeEach(async () => {
  const actual = await vi.importActual<typeof import('../../attempts/use-saved-clips')>(
    '../../attempts/use-saved-clips',
  );
  vi.mocked(useSavedClips).mockImplementation(actual.useSavedClips);
  candidates.mockResolvedValue(['a', 'b']);
  byIds.mockImplementation(async (ids) => ids.map((id) => clip(id)));
});

it('keeps the first pick when the archive returns tied library takes in reverse order', async () => {
  phone.known = ['a'];
  const first = clip('a', { tickUuid: 'log-a' });
  byIds.mockResolvedValue([{ ...first, id: 'other' }, first]);
  const several = {
    archive: owner,
    surface: 'library' as const,
    ids: ['a', 'other'],
    firstChoices: sendsByClimb([first]),
    climbName: first.climbName,
  };
  render(<PostSeveral id="draft" several={several} onClose={onClose} />);
  await screen.findByText('1 send');
  await tap('Post');
  expect(batch().selected.map(({ attempt }) => attempt.id)).toEqual(['a']);
});

it('checks the session again on entry and opens only the remaining send', async () => {
  const onOpen = vi.fn(() => expect(launch).not.toHaveBeenCalled());
  const view = render(offer(onOpen));
  await screen.findByText(choose);
  expect(candidates).toHaveBeenCalledWith(owner.catalog.db, session);
  candidates.mockResolvedValue(['b']);
  await tap(choose);
  expect(onOpen).toHaveBeenCalledOnce();
  expect(launch).toHaveBeenCalledExactlyOnceWith(owner, session);
  view.rerender(editor());
  await waitFor(() => expect(page()).toBe('Mountain b'));
  expect(candidates).toHaveBeenCalledTimes(2);
  expect(phone.confirm).not.toHaveBeenCalled();
  expect(phone.choose).not.toHaveBeenCalled();
  expect(phone.add).not.toHaveBeenCalled();
});

it('fills the width in large text, where the label would run off the screen', async () => {
  const view = render(offer());
  expect((await screen.findByText(choose)).dataset.fills).toBe('false');
  view.unmount();
  native.fontScale = 3.1;
  render(offer());
  expect((await screen.findByText(choose)).dataset.fills).toBe('true');
});

it('lines up with the row above it, at the leading edge', async () => {
  render(offer());
  const button = await screen.findByText(choose);
  expect(styleOf(button.parentElement?.parentElement ?? null)).toMatchObject({
    flexDirection: 'row',
    justifyContent: 'flex-start',
  });
});

it('keeps session order when the archive returns the clips in a different order', async () => {
  byIds.mockResolvedValue([clip('b'), clip('a')]);
  const view = render(editor());
  await waitFor(() => expect(page()).toBe('Mountain a'));
  phone.revision++;
  await act(async () => view.rerender(editor()));
  expect(page()).toBe('Mountain a');
  await tap('Next');
  expect(page()).toBe('Mountain b');
});

it('can leave out the first take when all the sends are of one climb', async () => {
  byIds.mockResolvedValue([clip('a'), clip('b', { climbUuid: 'a', climbName: 'Mountain a', startMs: 2500 })]);
  render(editor());
  await waitFor(() => expect(page()).toBe('Mountain a'));
  await tap('Leave this one out');
  expect(screen.getByTestId('saved').textContent).toBe('2500-11000');
  expect(phone.add).not.toHaveBeenCalled();
  await tap('Next');
  await tap('Post');
  expect(batch().selected.map(({ attempt }) => attempt.id)).toEqual(['b']);
});

it('hides the offer without access, for ineligible clips or after an account switch', async () => {
  phone.canPost = false;
  const view = render(offer());
  expect(candidates).not.toHaveBeenCalled();
  phone.canPost = true;
  byIds.mockResolvedValueOnce([
    clip('a', { outcome: 'try' }),
    clip('b', { postId: 'posted' }),
    clip('c', { local: false }),
  ]);
  await act(async () => view.rerender(offer()));
  expect(byIds).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button')).toBeNull();
  const read = Promise.withResolvers<Attempt[]>();
  byIds.mockReturnValueOnce(read.promise);
  phone.revision++;
  view.rerender(offer());
  await waitFor(() => expect(byIds).toHaveBeenCalledTimes(2));
  phone.current = false;
  await act(async () => read.resolve([clip('late')]));
  expect(screen.queryByRole('button')).toBeNull();
  expect(launch).not.toHaveBeenCalled();
});

it('keeps an approved page through a temporary archive error', async () => {
  const view = render(editor());
  await waitFor(() => expect(page()).toBe('Mountain a'));
  await tap('Next');
  byIds.mockRejectedValueOnce(new Error('temporarily locked'));
  phone.revision++;
  await act(async () => view.rerender(editor()));
  expect(page()).toBe('Mountain b');
  await tap('Next');
  expect(screen.getByRole('button', { name: 'Post 2' })).toBeTruthy();
  expect(phone.add).not.toHaveBeenCalled();
});

it('explains an empty session and allows leaving without opening Photos', async () => {
  candidates.mockResolvedValue([]);
  render(editor());
  await screen.findByText(/No sends are available/);
  expect(byIds).not.toHaveBeenCalled();
  await tap('close');
  expect(onClose).toHaveBeenCalledOnce();
  expect(phone.add).not.toHaveBeenCalled();
});

it('can close while the archive is still reading', async () => {
  const read = Promise.withResolvers<string[]>();
  candidates.mockReturnValueOnce(read.promise);
  const view = render(editor());
  await tap('close');
  expect(onClose).toHaveBeenCalledOnce();
  view.unmount();
  await act(async () => read.resolve(['a']));
  expect(phone.add).not.toHaveBeenCalled();
});
