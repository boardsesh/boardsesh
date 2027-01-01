// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { phone } = vi.hoisted(() => ({
  phone: {
    posts: [] as PostView[],
    done: [] as string[],
    onServer: [] as string[],
    asked: 0,
    agree: () => {},
    noLog: null as string | null,
    changing: 0,
    keptRunning: false,
  },
}));
vi.mock('../../../lib/video-post/cut-goes-on', () => ({ useCutGoesOnAway: () => phone.keptRunning }));
vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 1 }));
vi.mock('../../../lib/announce-queued', async () => {
  const { native } = await import('./fake-native');
  return { announceQueued: (words: string) => native.said.push(words) };
});
vi.mock('../../../lib/auth-store', () => ({ isAuthCredentialGenerationCurrent: () => true }));
vi.mock('../../../lib/climb-videos/video-lists', () => ({ refreshVideoLists: () => {} }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../../lib/video-post/climb-video-requests', () => ({
  deleteClimbVideo: async (id: string) => phone.onServer.push(id),
}));
vi.mock('../../../lib/video-post/use-video-posts', () => ({
  useVideoPosts: (project: PostingClimb | null) =>
    project
      ? phone.posts.filter(({ climb }) => climb.boardName === project.boardName && climb.uuid === project.climbUuid)
      : phone.posts,
  videoPostActions: {
    tryAgain: (id: string) => {
      phone.done.push(`again ${id}`);
      return id;
    },
    allowMobileData: (id: string) => phone.done.push(`mobile data for ${id}`),
    waitForWifi: (id: string) => phone.done.push(`Wi-Fi for ${id}`),
    discard: (id: string) => phone.done.push(`discard ${id}`),
  },
}));
vi.mock('../../../providers/dialog-provider', () => ({
  useConfirm: () => async () => {
    phone.asked += 1;
    return true;
  },
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../climb-videos/LogVideoPicture', () => ({ PosterCard: () => null }));
vi.mock('../../board-discovery/OfflineDownloadProgressBar', () => ({
  OfflineDownloadProgressBar: ({ fraction }: { fraction: number }) => <progress title={String(fraction)} />,
}));
vi.mock('../../InsetGroupedCell', () => ({
  InsetGroupedCell: ({ children }: { children: ReactNode }) => <section>{children}</section>,
  insetGroupedPosition: () => 'only',
}));
vi.mock('../../ModalSheet', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.ModalSheet);
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../Text', async () => (await import('./fake-native')).controls.Text);
vi.mock('../../TextAction', () => ({
  TextAction: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock('../../video-player/use-change-log', () => ({
  useChangeLog: () => ({
    noLog: phone.noLog,
    whoWatches: phone.noLog && 'Only you: your log didn’t save',
    open: () => (phone.changing += 1),
    sheet: null,
  }),
}));
vi.mock('../use-video-rules', () => ({
  useVideoRules: () => ({
    ask: (then: () => void) => {
      phone.agree = then;
    },
    sheet: null,
  }),
}));

import { post, UPLOADING } from '../../../lib/climb-videos/__tests__/fixture';
import type { PostStatus } from '../../../lib/video-post/post-queue';
import type { PostView } from '../../../lib/video-post/post-views';
import type { PostingClimb } from '../../../lib/video-post/use-video-posts';
import PostingSheet from '../PostingSheet';
import { native, resetNative } from './fake-native';

const DROPPED: PostStatus = { kind: 'failed', reason: 'kept-dropping', canTryAgain: true };
const client = new QueryClient();
const noop = () => {};
const sheet = (project?: PostingClimb) => (
  <QueryClientProvider client={client}>
    <PostingSheet project={project} visible onClose={noop} onFullyDismissed={noop} />
  </QueryClientProvider>
);
const has = (id: string, status: PostStatus, changes: Partial<PostView> = {}) => post({ id, status, ...changes });
const rows = () => screen.queryAllByTestId(/^posting-/);
const title = () => screen.getByTestId('sheet-top-bar-title').textContent;
const actions = (at = 0) =>
  within(rows()[at])
    .queryAllByRole('button')
    .map((button) => button.textContent);
const press = async (name: string, at = 0) => {
  await act(async () => void fireEvent.click(within(rows()[at]).getByRole('button', { name })));
};

beforeEach(() => {
  resetNative();
  Object.assign(phone, { posts: [], done: [], onServer: [], asked: 0, agree: () => {}, noLog: null, changing: 0 });
});
afterEach(cleanup);

describe('the sheet of what they are posting', () => {
  it('has each of them with its climb, its board, where it is and how far', () => {
    phone.posts = [has('a', UPLOADING), has('b', { kind: 'queued' }), has('old', { kind: 'live' })];
    render(sheet());
    expect(rows()).toHaveLength(2);
    expect(rows()[0].textContent).toContain('Floats Your BoatKilter Board · 40°Posting, 43%.');
    expect(screen.getAllByRole('progressbar').map((bar) => bar.title)).toEqual(['0.43']);
    expect([title(), actions()]).toEqual(['Posting', ['Stop posting']]);
  });

  it('limits the sheet and its actions to the climb it opened on', async () => {
    const { climb } = post();
    const project = { boardName: climb.boardName, climbUuid: climb.uuid };
    const elsewhere = has('other', { kind: 'preparing' }, { climb: { ...climb, uuid: 'other' } });
    const otherBoard = has('elsewhere', DROPPED, { climb: { ...climb, boardName: 'tension' } });
    phone.posts = [elsewhere, otherBoard, has('here', DROPPED)];
    const { rerender } = render(sheet(project));
    expect(rows()).toHaveLength(1);
    expect(title()).toBe('Didn’t post');
    expect(document.body.textContent).not.toContain('Keep Boardsesh open');
    await press('Try again');
    expect(phone.done).toEqual(['again here']);

    phone.posts = [elsewhere, otherBoard, has('here', { kind: 'live' })];
    rerender(sheet(project));
    expect(rows()).toHaveLength(1);
    expect(screen.getByTestId('posting-here')).toBeTruthy();
    phone.posts = [elsewhere, otherBoard];
    rerender(sheet(project));
    expect(rows()).toHaveLength(0);
  });

  it('has words for a climb that was saved without its name', () => {
    const { climb } = post();
    phone.posts = [has('a', UPLOADING, { climb: { ...climb, name: '' } })];
    render(sheet());
    expect(rows()[0].textContent).toContain('Unknown Climb');
  });

  it('answers the question about mobile data right there, both ways', async () => {
    phone.posts = [has('a', { kind: 'mobile-data-question' }), has('b', { kind: 'waiting-for-wifi' })];
    render(sheet());
    expect(rows()[0].textContent).toContain('Use 31 MB of mobile data?');
    // Under the whole card: the way out leads, and the two answers stay together.
    const [stop, answers] = screen.getByTestId('answers-for-a').children;
    expect([stop.textContent, answers.textContent]).toEqual(['Stop posting', 'Wait for Wi‑FiPost now']);
    await press('Wait for Wi‑Fi');
    await press('Post now');
    await press('Post now', 1);
    expect(phone.done).toEqual(['Wi-Fi for a', 'mobile data for a', 'mobile data for b']);
  });

  it('tries one again or removes it, without a question for what is only on this phone', async () => {
    phone.posts = [has('a', DROPPED), has('b', { kind: 'failed', reason: 'file-gone', canTryAgain: false })];
    render(sheet());
    expect(title()).toBe('Didn’t post');
    expect([actions(), actions(1)]).toEqual([['Remove this video', 'Try again'], ['Remove this video']]);
    await press('Try again');
    await press('Remove this video', 1);
    expect(phone.done[0]).toBe('again a');
    expect(phone.done).toContain('discard b');
    expect(phone.asked).toBe(0);
  });

  it('asks before it stops one that is on its way', async () => {
    phone.posts = [has('a', { kind: 'queued' })];
    render(sheet());
    await press('Stop posting');
    expect([phone.asked, phone.done]).toEqual([1, ['discard a']]);
  });

  it('goes on with one that waits for the rules once they agreed', async () => {
    phone.posts = [has('a', { kind: 'failed', reason: 'rules', canTryAgain: true })];
    render(sheet());
    await press('See the rules');
    expect(phone.done).toEqual([]);
    phone.agree();
    expect(phone.done).toEqual(['again a']);
  });

  it('says what they have to do while one is made ready', () => {
    phone.posts = [has('a', UPLOADING), has('b', { kind: 'preparing' }), has('c', { kind: 'preparing' })];
    const { rerender } = render(sheet());
    expect(document.body.textContent).toContain('Keep Boardsesh open until they start posting.');
    phone.posts = [has('a', UPLOADING)];
    rerender(sheet());
    expect(document.body.textContent).not.toContain('Keep Boardsesh open');
    // The system keeps the app running with the GPU, so the cut carries on in another app.
    phone.keptRunning = true;
    phone.posts = [has('b', { kind: 'preparing' })];
    rerender(sheet());
    expect(document.body.textContent).not.toContain('Keep Boardsesh open');
    phone.keptRunning = false;
  });

  it('never says that one is on the climb whose log didn’t save, and leads to another log', async () => {
    phone.posts = [has('a', UPLOADING)];
    const { rerender } = render(sheet());
    phone.noLog = 'refused';
    phone.posts = [has('a', { kind: 'live' })];
    rerender(sheet());
    expect(rows()[0].textContent).toContain('Only you: your log didn’t save');
    expect(rows()[0].textContent).not.toContain('It’s on the climb.');
    await press('Change log');
    expect(phone.changing).toBe(1);
  });

  it('says of one that the app was closed on to post it again', () => {
    phone.posts = [has('a', { kind: 'failed', reason: 'not-queued', words: '', canTryAgain: false })];
    render(sheet());
    expect(rows()[0].textContent).toContain('Didn’t go up. Post it again.');
    expect(actions()).toEqual(['Remove this video']);
  });

  it('keeps one that goes up while they look, says so, and is empty once they removed the last one', () => {
    phone.posts = [has('a', UPLOADING)];
    const { rerender } = render(sheet());
    phone.posts = [has('a', { kind: 'live' })];
    rerender(sheet());
    expect(rows()[0].textContent).toContain('It’s on the climb.');
    expect([actions(), native.said]).toEqual([[], []]);
    phone.posts = [];
    rerender(sheet());
    expect(rows()).toEqual([]);
    expect(document.body.textContent).toContain('Nothing is posting right now.');
  });
});
