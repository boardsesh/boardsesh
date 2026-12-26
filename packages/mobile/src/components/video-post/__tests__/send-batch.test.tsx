// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Fragment, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeOpenings } from '../../../lib/attempts/__tests__/fake-opening';
import { versionText } from '../../../lib/attempts/__tests__/linked-phone';
import type { Archive } from '../../../lib/attempts/use-archive';
import type { Attempt } from '../../../lib/attempts/types';
import type { queueSends } from '../../../lib/video-post/send-batch';
import type { VideoDraft } from '../open-post-video';
import { appGoes, pressBack, resetNative } from './fake-native';
import { useSavedPosts } from '../use-saved-posts';

type List = { data: Attempt[]; ListHeaderComponent: ReactNode; renderItem: (props: { item: Attempt }) => ReactNode };
const phone = vi.hoisted(() => ({
  focused: true,
  current: true,
  canPost: true,
  accepted: true,
  flags: true,
  editor: vi.fn<(draft: VideoDraft) => void>(),
  queue: vi.fn<typeof queueSends>(),
  confirm: vi.fn<() => Promise<boolean>>(),
  ask: vi.fn<(done: () => void) => void>(),
  posts: [] as { id: string; uri: string; percent?: number }[],
  notify: new Set<() => void>(),
  still: vi.fn<(id: string) => void>(),
  list: vi.fn<(data: Attempt[], renderItem: List['renderItem']) => void>(),
}));
vi.mock('react-native', async () => ({
  ...(await import('./fake-native')).reactNative,
  FlatList: ({ data, ListHeaderComponent, renderItem }: List) => {
    phone.list(data, renderItem);
    return (
      <>
        {ListHeaderComponent}
        {data.map((item) => (
          <Fragment key={item.id}>{renderItem({ item })}</Fragment>
        ))}
      </>
    );
  },
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock('expo-router', () => ({ useIsFocused: () => phone.focused }));
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('../../Text', async () => (await import('./fake-native')).controls.Text);
vi.mock('../../Button', () => ({
  Button: ({ title, onPress, disabled }: { title: string; onPress: () => void; disabled?: boolean }) => (
    <button disabled={disabled} onClick={onPress}>
      {title}
    </button>
  ),
}));
vi.mock('../../attempts/AttemptStill', () => ({
  AttemptStill: ({ attempt }: { attempt: Attempt }) => {
    phone.still(attempt.id);
    return (
      <span>
        {attempt.id} cover {attempt.coverMs}
      </span>
    );
  },
}));
vi.mock('../../attempts/FromCloud', () => ({
  FromCloud: ({ fraction, stop }: { fraction: number; stop: () => void }) => (
    <button onClick={stop}>iCloud {fraction}</button>
  ),
}));
vi.mock('../../../lib/video-post/kept-videos', () => ({ keptVideos: { sizeOf: () => 48_000_000 } }));
vi.mock('../../attempts/use-may-fetch', () => {
  const mayFetch = async () => true;
  return { useMayFetch: () => mayFetch };
});
vi.mock('../../../hooks/use-keep-awake-while', () => ({ useKeepAwakeWhile: () => {} }));
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 42 }));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => phone.confirm }));
vi.mock('../../../providers/feature-flags-provider', () => ({ useFeatureFlag: () => phone.flags }));
vi.mock('../../../../modules/video-cut/src', () => ({ isVideoCutAvailable: () => true }));
vi.mock('../use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ canWatch: true, canPost: phone.canPost }),
}));
vi.mock('../open-post-video', () => ({ openPostVideo: phone.editor }));
vi.mock('../use-video-rules', () => ({ useVideoRules: () => ({ rulesAccepted: phone.accepted, ask: phone.ask }) }));
vi.mock('../../../lib/video-post/use-video-posts', () => ({ useAllVideoPosts: () => phone.posts }));
vi.mock('../../../lib/video-post/phone-copy', () => ({}));
vi.mock('../../../lib/video-post/video-posts', () => ({
  videoPosts: {
    subscribe: (callback: () => void) => {
      phone.notify.add(callback);
      return () => phone.notify.delete(callback);
    },
  },
  postViews: { all: () => phone.posts },
}));
vi.mock('../../../lib/video-post/climb-video-requests', () => ({}));
vi.mock('../../../lib/video-post/send-batch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/video-post/send-batch')>()),
  queueSends: phone.queue,
}));
const archive = {
  owner: 'climber',
  key: 'one',
  current: () => phone.current,
  uri: (id: string) => 'private-' + id,
} as unknown as Archive;
const clip = (id: string, patch: Partial<Attempt> = {}): Attempt => ({
  id,
  climbName: 'Mountain ' + id,
  climbUuid: id,
  boardName: 'kilter',
  layoutId: 1,
  angle: 35,
  isMirror: false,
  tickUuid: null,
  sessionId: null,
  recordedAt: 1,
  attemptNumber: 1,
  bytes: 1234,
  width: 720,
  height: 1280,
  local: true,
  cloud: false,
  durationMs: 14000,
  startMs: 1000,
  endMs: 11000,
  coverMs: 0,
  outcome: 'send',
  postId: null,
  ...patch,
});
const list = [
  clip('a'),
  clip('b'),
  clip('c', { climbUuid: 'a', angle: 40 }),
  clip('d', { outcome: 'try' }),
  clip('e', { postId: 'old' }),
];
function Saved({ clips = list }: { clips?: Attempt[] }) {
  const posts = useSavedPosts(archive, clips);
  return posts.screen ?? posts.action;
}
const tap = (name: string, index = 0) => fireEvent.click(screen.getAllByRole('button', { name })[index]);
function select(index = 0) {
  tap('Review send for beta', index);
  const draft = phone.editor.mock.lastCall?.[0];
  const source = draft?.archive;
  if (!source || source.batch?.kind !== 'select') {
    throw new Error('Expected the edit screen');
  }
  const batch = source.batch;
  expect(source.edit.muted).toBe(true);
  act(() => batch.add({ ...source.edit, coverAtMs: 5500, trim: { startMs: 2000, endMs: 10000 } }));
}
const open = () => {
  const view = render(<Saved />);
  tap('Choose sends to post');
  return view;
};
beforeEach(() => {
  resetNative();
  vi.resetAllMocks();
  Object.assign(phone, { focused: true, current: true, canPost: true, accepted: true, flags: true, posts: [] });
  phone.confirm.mockResolvedValue(true);
  phone.queue.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('sharing saved videos', () => {
  it('hides the entry without access or when there are no eligible sends', () => {
    phone.flags = false;
    const view = render(<Saved />);
    expect(screen.queryByRole('button')).toBeNull();
    phone.flags = true;
    phone.canPost = false;
    view.rerender(<Saved />);
    expect(screen.queryByRole('button')).toBeNull();
    phone.canPost = true;
    view.rerender(<Saved clips={list.slice(3)} />);
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('starts empty and requires a separate confirmation after each edit is approved', async () => {
    open();
    expect(screen.getAllByText('Review send for beta')).toHaveLength(3);
    tap('Post selected (0)');
    expect(phone.confirm).not.toHaveBeenCalled();
    select();
    expect(screen.getByText('a cover 5500')).toBeTruthy();
    expect(screen.getByText(/0:02.0 – 0:10.0/)).toBeTruthy();
    expect(screen.getByText(/Another video for this climb/)).toBeTruthy();
    select(1);
    expect(phone.queue).not.toHaveBeenCalled();
    phone.confirm.mockResolvedValueOnce(false);
    await act(async () => {
      tap('Post selected (2)');
    });
    expect(phone.queue).not.toHaveBeenCalled();
    await act(async () => {
      tap('Post selected (2)');
    });
    expect(phone.queue).toHaveBeenCalledOnce();
    const [{ selected, generation }] = phone.queue.mock.calls[0];
    expect(generation).toBe(42);
    expect(selected.map((item) => item.attempt.id)).toEqual(['a', 'b']);
  });
  it('asks for confirmation after the rules close and never posts solely on agreement', async () => {
    phone.accepted = false;
    const page = open();
    select();
    tap('Post selected (1)');
    expect(phone.ask).toHaveBeenCalledOnce();
    expect(phone.confirm).not.toHaveBeenCalled();
    phone.accepted = true;
    phone.confirm.mockResolvedValue(false);
    page.rerender(<Saved />);
    await act(async () => phone.ask.mock.calls[0][0]());
    expect(phone.confirm).toHaveBeenCalledOnce();
    expect(phone.queue).not.toHaveBeenCalled();
  });
  it('drops approval for a changed edit and ignores an old confirmation after access loss', async () => {
    const page = open();
    select();
    page.rerender(<Saved clips={[clip('a', { endMs: 7500 })]} />);
    expect(screen.getByText('Post selected (0)')).toBeTruthy();
    select();
    const answer = Promise.withResolvers<boolean>();
    phone.confirm.mockReturnValueOnce(answer.promise);
    tap('Post selected (1)');
    phone.canPost = false;
    page.rerender(<Saved />);
    await act(async () => answer.resolve(true));
    expect(phone.queue).not.toHaveBeenCalled();
  });
  it('keeps all cards still on progress and updates only the retried send on a new queue ID', async () => {
    const page = open();
    select();
    phone.posts = [{ id: 'initial', uri: 'kept', percent: 10 }];
    phone.queue.mockImplementationOnce(async ({ selected, onQueued }) =>
      onQueued({ ...selected[0], postId: 'initial', queueUri: 'kept' }),
    );
    await act(async () => tap('Post selected (1)'));
    const [rows, renderItem] = phone.list.mock.lastCall!;
    phone.still.mockClear();
    phone.list.mockClear();
    const update = (id: string, percent: number) => {
      phone.posts = [
        { id, uri: 'kept', percent },
        { id: 'unrelated', uri: 'other' },
      ];
      act(() => phone.notify.forEach((listener) => listener()));
    };
    update('initial', 75);
    expect(phone.list).not.toHaveBeenCalled();
    page.rerender(<Saved />);
    expect(phone.list.mock.lastCall?.[0]).toBe(rows);
    expect(phone.list.mock.lastCall?.[1]).toBe(renderItem);
    page.rerender(<Saved clips={list.map((item) => ({ ...item }))} />);
    expect(phone.still).not.toHaveBeenCalled();
    page.rerender(
      <Saved clips={list.map((item) => ({ ...item, postId: item.id === 'a' ? 'initial' : item.postId }))} />,
    );
    expect(phone.still.mock.calls).toEqual([['a']]);
    phone.still.mockClear();
    update('retry', 0);
    expect(phone.still.mock.calls).toEqual([['a']]);
    tap('View post and sharing options');
    expect(phone.editor.mock.lastCall?.[0].archive?.batch).toEqual({ kind: 'queued', id: 'retry' });
  });

  it('shows the current post on retry and no stale sharing action after removal', async () => {
    const page = open();
    select();
    phone.posts = [{ id: 'initial', uri: 'kept' }];
    phone.queue.mockImplementationOnce(async ({ selected, onQueued }) =>
      onQueued({ ...selected[0], postId: 'initial', queueUri: 'kept' }),
    );
    await act(async () => {
      tap('Post selected (1)');
    });
    phone.posts = [{ id: 'retry', uri: 'kept' }];
    page.rerender(<Saved />);
    tap('View post and sharing options');
    const source = phone.editor.mock.lastCall?.[0].archive;
    expect(source?.batch).toEqual({ kind: 'queued', id: 'retry' });
    expect(source?.edit.trim).toEqual({ startMs: 2000, endMs: 10000 });
    phone.posts = [];
    act(() => phone.notify.forEach((listener) => listener()));
    expect(screen.queryByText('View post and sharing options')).toBeNull();
    expect(screen.getByText(/left the queue/)).toBeTruthy();
    expect(screen.queryByText(/Queued 1/)).toBeNull();
    expect(phone.queue).toHaveBeenCalledOnce();
  });
  it('reopens the exact approved edit without adding the starter stickers again', () => {
    open();
    select();
    expect(phone.editor.mock.lastCall?.[0].archive?.batch).toMatchObject({ revisiting: false });
    tap('Review send for beta');
    const source = phone.editor.mock.lastCall?.[0].archive;
    expect(source?.batch).toMatchObject({ revisiting: true });
    expect(source?.edit.coverAtMs).toBe(5500);
  });
  it('cancels a pending confirmation even after the screen regains focus', async () => {
    const page = open();
    select();
    const answer = Promise.withResolvers<boolean>();
    phone.confirm.mockReturnValueOnce(answer.promise);
    tap('Post selected (1)');
    phone.focused = false;
    page.rerender(<Saved />);
    phone.focused = true;
    page.rerender(<Saved />);
    await act(async () => answer.resolve(true));
    expect(phone.queue).not.toHaveBeenCalled();
    expect(screen.getByText('Post selected (1)')).toBeTruthy();
  });
  it('keeps Back inside a busy batch and cancels unfinished copies on backgrounding', async () => {
    open();
    select();
    const waiting = Promise.withResolvers<void>();
    phone.queue.mockReturnValue(waiting.promise);
    tap('Post selected (1)');
    await waitFor(() => expect(phone.queue).toHaveBeenCalledOnce());
    const [{ signal }] = phone.queue.mock.calls[0];
    pressBack();
    expect(signal.aborted).toBe(false);
    expect(screen.getByText('Stop adding videos')).toBeTruthy();
    appGoes('background');
    expect(signal.aborted).toBe(true);
    await act(async () => waiting.resolve());
  });
});

describe('a send that stays in their own photos', () => {
  const linked = clip('far', { bytes: 1, link: 'here', version: versionText() });
  const setUp = () => {
    const { asked, openVideo } = fakeOpenings();
    Object.assign(archive, {
      uri: () => null,
      openVideo,
      links: { latest: async () => ({ ...linked, version: undefined, endMs: 9000 }), isSame: async () => true },
    });
    const view = render(<Saved clips={[linked]} />);
    tap('Choose sends to post');
    tap('Review send for beta');
    return Object.assign(asked, { view });
  };

  it('opens the editor once it is here, on the video the way it is now', async () => {
    const [video] = setUp();
    act(() => video.progress(0.3));
    expect(screen.getByText('iCloud 0.3')).toBeTruthy();
    expect(phone.editor).not.toHaveBeenCalled();
    await act(async () => video.opens('file:///photos/far.mov'));
    expect(screen.queryByText('iCloud 0.3')).toBeNull();
    expect(phone.editor.mock.lastCall?.[0]).toMatchObject({
      bytes: 48_000_000,
      video: { uri: 'file:///photos/far.mov' },
      archive: { batch: { kind: 'select' }, edit: { trim: { endMs: 9000 } } },
    });
    expect(video.release).not.toHaveBeenCalled();
  });

  it('stops with Back, and says when it can not be opened', async () => {
    const asked = setUp();
    act(() => asked[0].progress(0.3));
    await act(async () => pressBack());
    expect(asked[0].release).toHaveBeenCalled();
    expect(screen.queryByText(/Couldn’t open this send/)).toBeNull();
    tap('Review send for beta');
    await act(async () => asked[1].fails('offline'));
    expect(screen.getByText(/Connect to get it/)).toBeTruthy();
    tap('Review send for beta');
    await act(async () => asked[2].fails('unreadable'));
    expect(screen.getByText(/Couldn’t open this send/)).toBeTruthy();
    expect(phone.editor).not.toHaveBeenCalled();
  });

  const approve = async (asked: ReturnType<typeof setUp>) => {
    Object.assign(archive.links, { latest: async () => linked });
    await act(async () => asked[0].opens('file:///photos/far.mov'));
    const { batch, edit } = phone.editor.mock.lastCall?.[0].archive ?? {};
    act(() => {
      if (batch?.kind === 'select' && edit) {
        batch.add(edit);
      }
    });
  };

  it('says why an approved one left the selection after an edit in their photos', async () => {
    const asked = setUp();
    await approve(asked);
    expect(screen.getByText('Post selected (1)')).toBeTruthy();
    asked.view.rerender(<Saved clips={[{ ...linked, endMs: 9000, version: versionText({ edited: true }) }]} />);
    expect(screen.getByText('Post selected (0)')).toBeTruthy();
    expect(screen.getByText(/changed in your photos/)).toBeTruthy();
  });

  it.each(['deleted', 'edited'])('still shows a post after its video was %s in their photos', async (what) => {
    const asked = setUp();
    await approve(asked);
    phone.queue.mockImplementation(async ({ selected, onQueued }) =>
      onQueued({ ...selected[0], postId: 'sent', queueUri: 'kept' }),
    );
    phone.posts = [{ id: 'sent', uri: 'kept' }];
    await act(async () => tap('Post selected (1)'));
    tap('View post and sharing options');
    if (what === 'edited') {
      Object.assign(archive.links, { latest: async () => ({ ...linked, version: versionText({ edited: true }) }) });
      // The list hears about the edit as well.
      asked.view.rerender(
        <Saved clips={[{ ...linked, postId: 'sent', endMs: 9000, version: versionText({ edited: true }) }]} />,
      );
      expect(screen.getByText('View post and sharing options')).toBeTruthy();
      await act(async () => asked[1].opens('file:///photos/before.mov'));
      await act(async () => asked[2].opens('file:///photos/far.mov'));
      expect(asked[2].release).toHaveBeenCalled();
    } else {
      await act(async () => asked[1].fails('gone'));
    }
    expect(phone.editor.mock.lastCall?.[0]).toMatchObject({
      video: { uri: '' },
      archive: { batch: { kind: 'queued', id: 'sent' }, edit: { trim: { endMs: 11000 } } },
    });
    expect(screen.queryByText(/Couldn’t open this send/)).toBeNull();
  });
});
