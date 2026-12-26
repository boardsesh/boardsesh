import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Fragment, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import type { Archive } from '../../../lib/attempts/use-archive';
import type { Attempt } from '../../../lib/attempts/types';
import type { queueSends } from '../../../lib/video-post/send-batch';
import type { PrivacyAudience, PrivacySettings } from '@boardsesh/graphql/operations/privacy';
import type { VideoDraft } from '../open-post-video';
import type { ApprovedLog } from '../use-log-to-post';
import { resetNative } from './fake-native';
import { useSavedPosts } from '../use-saved-posts';

// The selection of a batch, with the editor, the queue and what the server says about logs as fakes. Import
// this before anything of the app: it is what puts the stand-ins in place.

type List = { data: Attempt[]; ListHeaderComponent: ReactNode; renderItem: (props: { item: Attempt }) => ReactNode };
type Answers = { audience?: PrivacyAudience; isGone: boolean }[];
const { phone } = vi.hoisted(() => ({
  phone: {
    focused: true,
    current: true,
    canPost: true,
    accepted: true,
    flags: true,
    editor: vi.fn<(draft: VideoDraft) => void>(),
    queue: vi.fn<typeof queueSends>(),
    confirm: vi.fn<(question: { message?: string }) => Promise<boolean>>(),
    ask: vi.fn<(done: () => void) => void>(),
    mayFetch: vi.fn<() => Promise<boolean>>(),
    posts: [] as { id: string; uri: string; percent?: number }[],
    notify: new Set<() => void>(),
    still: vi.fn<(id: string) => void>(),
    account: undefined as Partial<PrivacySettings> | undefined,
    /** Who can see each log now. One that is not here has no answer yet. */
    audiences: {} as Record<string, PrivacyAudience>,
    gone: [] as string[],
    /** What the server says when it is asked once more. The same, unless a test says otherwise. */
    asksAgain: async (_uuids: readonly string[], _signal: AbortSignal): Promise<Answers | void> => {},
    answers: new Map<string, Answers>(),
    list: vi.fn<(data: Attempt[], renderItem: List['renderItem']) => void>(),
  },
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
vi.mock('../../attempts/use-photo-access', () => {
  const access = { access: 'all', refresh: async () => 'all' };
  return { usePhotoAccess: () => access };
});
vi.mock('../../attempts/use-may-fetch', () => {
  const mayFetch = () => phone.mayFetch();
  return { useMayFetch: () => mayFetch };
});
vi.mock('../../../lib/video-post/kept-videos', () => ({ keptVideos: { sizeOf: () => 48_000_000 } }));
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
vi.mock('../../../lib/video-post/use-video-posts', () => ({}));
vi.mock('../../../lib/attempts/published-attempt', () => ({}));
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({ usePrivacySettings: () => ({ data: phone.account }) }));
vi.mock('../../../lib/graphql/hooks/use-resource-privacy', () => ({
  // The same answer is the same array, as from the real one.
  useContentAudiences: (_type: string, uuids: string[]) => {
    const found = uuids.map((uuid) => ({ audience: phone.audiences[uuid], isGone: phone.gone.includes(uuid) }));
    const key = JSON.stringify(found);
    phone.answers.set(key, phone.answers.get(key) ?? found);
    return phone.answers.get(key);
  },
  useAskContentAudiences: () => async (uuids: readonly string[], signal: AbortSignal) => {
    const said = await phone.asksAgain(uuids, signal);
    return said ?? uuids.map((uuid) => ({ audience: phone.audiences[uuid], isGone: phone.gone.includes(uuid) }));
  },
}));
vi.mock('../../../lib/video-post/send-batch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/video-post/send-batch')>()),
  queueSends: phone.queue,
}));
export const OPEN: Partial<PrivacySettings> = { enabled: true, isPrivate: false, privacyRevision: 3 };
export const archive = {
  owner: 'climber',
  key: 'one',
  current: () => phone.current,
  uri: (id: string) => 'private-' + id,
  films: { hold: () => () => {} },
} as unknown as Archive;
export const clip = (id: string, patch: Partial<Attempt> = {}): Attempt => ({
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
export const list = [
  clip('a'),
  clip('b'),
  clip('c', { climbUuid: 'a', angle: 40 }),
  clip('d', { outcome: 'try' }),
  clip('e', { postId: 'old' }),
];
export function Saved({ clips = list }: { clips?: Attempt[] }) {
  const posts = useSavedPosts(archive, clips);
  return posts.screen ?? posts.action;
}
export const tap = (name: string, index = 0) => fireEvent.click(screen.getAllByRole('button', { name })[index]);
export const approvedLog = (attempt: string, changes: Partial<ApprovedLog> = {}): ApprovedLog => {
  const climb = { boardName: 'kilter', uuid: attempt, name: `Mountain ${attempt}`, angle: 35, isMirror: false };
  const target = { climb, difficulty: null, isHidden: false, sticker: null, caption: '' };
  const uuid = `log-${attempt}`;
  return {
    uuid,
    newUuid: `new-${attempt}`,
    form: { status: 'send', tries: 1 },
    audience: 'public',
    privacyRevision: 3,
    isSavedHere: false,
    target,
    settle: async () => ({ uuid, audience: 'public', target }),
    ...changes,
  };
};
export function select(index = 0, log: Partial<ApprovedLog> = {}) {
  tap('Review send for beta', index);
  const draft = phone.editor.mock.lastCall?.[0];
  const source = draft?.archive;
  if (!source || source.batch?.kind !== 'select') {
    throw new Error('Expected the edit screen');
  }
  const batch = source.batch;
  expect(source.edit.muted).toBe(true);
  act(() =>
    batch.add(
      { ...source.edit, coverAtMs: 5500, trim: { startMs: 2000, endMs: 10000 } },
      approvedLog(draft.target.climb.uuid, log),
    ),
  );
}
export const open = () => {
  const view = render(<Saved />);
  tap('Choose sends to post');
  return view;
};
beforeEach(() => {
  resetNative();
  vi.resetAllMocks();
  Object.assign(phone, { focused: true, current: true, canPost: true, accepted: true, flags: true, posts: [] });
  Object.assign(phone, { account: OPEN, audiences: { 'log-a': 'public', 'log-b': 'public' }, gone: [] });
  phone.asksAgain = async () => {};
  phone.confirm.mockResolvedValue(true);
  phone.mayFetch.mockResolvedValue(true);
  phone.queue.mockResolvedValue(undefined);
});
afterEach(cleanup);

export { phone };
