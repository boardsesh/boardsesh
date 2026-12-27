import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, beforeEach, vi } from 'vitest';
import type { Archive } from '../../../lib/attempts/use-archive';
import type { Attempt } from '../../../lib/attempts/types';
import type { queueSends } from '../../../lib/video-post/send-batch';
import type { PrivacyAudience, PrivacySettings } from '@boardsesh/graphql/operations/privacy';
import type { VideoEdit } from '@boardsesh/video-edit';
import type { ClimbVideoBoard } from '../../../lib/video-post/climb-video-requests';
import type { ApprovedLog } from '../use-log-to-post';
import type { ApprovedPlace } from '../use-place-to-post';
import { resetNative } from './fake-native';

// Several sends on their way to Boardsesh. The trim, the log and the board of a page have tests of their own, so a
// page is a few buttons here, and the queue and what the server says about logs are fakes too. Import this before
// anything of the app: it is what puts the stand-ins in place.

type Answers = { audience?: PrivacyAudience; isGone: boolean }[];
type QueuedPost = { id: string; uri: string; line?: string };
const { phone } = vi.hoisted(() => ({
  phone: {
    focused: true,
    current: true,
    canPost: true,
    accepted: true,
    isMetered: true,
    clips: [] as Attempt[],
    revision: 0,
    /** What a page says when it is asked for its log, by climb. */
    logs: {} as Record<string, Partial<ApprovedLog>>,
    /** The board that a log names. None unless a test says so. */
    board: null as ClimbVideoBoard | null,
    /** Climbs whose page has another log or board than the one that has the yes. */
    movedOn: [] as string[],
    /** Climbs whose log and board are there for a video that has no page yet. Otherwise the logbook didn't load. */
    known: [] as string[],
    /** Climbs whose logbook is on its way for as long as the test says. */
    loading: [] as string[],
    /** Climbs that are looked up right now, and the most there were at once. */
    lookedUp: new Set<string>(),
    mostAtOnce: 0,
    sawEdit: vi.fn(),
    /** Climbs whose log is another one than the page opened with. */
    relogged: [] as string[],
    /** A log that is still being saved has no name yet. */
    nameless: [] as string[],
    saveCrop: vi.fn(),
    queue: vi.fn<typeof queueSends>(),
    confirm: vi.fn<(question: { title: string; message?: string }) => Promise<boolean>>(),
    ask: vi.fn<(done: () => void) => void>(),
    mayFetch: vi.fn<() => Promise<boolean>>(),
    posts: [] as QueuedPost[],
    notify: new Set<() => void>(),
    opened: [] as unknown[],
    account: undefined as Partial<PrivacySettings> | undefined,
    /** Who can see each log now. One that is not here has no answer yet. */
    audiences: {} as Record<string, PrivacyAudience>,
    gone: [] as string[],
    /** What the server says when it is asked once more. The same, unless a test says otherwise. */
    asksAgain: async (_uuids: readonly string[], _signal: AbortSignal): Promise<Answers | void> => {},
    answers: new Map<string, Answers>(),
  },
}));
vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 0 }) }));
vi.mock('expo-router', () => ({ router: {}, useIsFocused: () => phone.focused }));
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('../../ActivityIndicator', async () => (await import('./fake-native')).controls.ActivityIndicator);
vi.mock('../../InlineSheetError', async () => (await import('./fake-native')).controls.InlineSheetError);
vi.mock('../../InsetGroupedActionRow', async () => (await import('./fake-native')).controls.InsetGroupedActionRow);
vi.mock('../../InsetGroupedList', async () => (await import('./fake-native')).controls.InsetGroupedList);
vi.mock('../../PressableSurface', async () => (await import('./fake-native')).controls.PressableSurface);
vi.mock('../../ReadableColumn', async () => (await import('./fake-native')).controls.ReadableColumn);
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../Text', async () => (await import('./fake-native')).controls.Text);
vi.mock('../../attempts/AttemptStill', () => ({
  AttemptStill: ({ attempt }: { attempt: Attempt }) => <i data-testid={`still ${attempt.id}`} />,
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
vi.mock('../../attempts/use-saved-clips', () => ({ useSavedClips: vi.fn(() => phone.clips) }));
vi.mock('../../climb-videos/use-video-words', () => ({
  useVideoWords: () => (video: QueuedPost) => ({ line: video.line ?? 'On its way' }),
}));
vi.mock('../../../lib/climb-videos/shown-video', () => ({
  shownPost: (post: QueuedPost) => ({ ...post, stage: { kind: 'queued' } }),
}));
vi.mock('../../video-player/open-video', () => ({ openVideo: (toWatch: unknown) => phone.opened.push(toWatch) }));
vi.mock('../use-followed-post', async () => {
  const { useSyncExternalStore } = await import('react');
  const { videoPosts } = await import('../../../lib/video-post/video-posts');
  return {
    useFollowedPost: (id: string, _climb: object, uri?: string) => {
      const posts = useSyncExternalStore(videoPosts.subscribe, () => phone.posts);
      return { post: posts.find((post) => post.id === id || post.uri === uri) ?? null };
    },
  };
});
vi.mock('../../../lib/connectivity/metered', () => ({ useIsMetered: () => phone.isMetered }));
vi.mock('../../../lib/video-post/kept-videos', () => ({ keptVideos: { sizeOf: () => 48_000_000 } }));
vi.mock('../../../hooks/use-keep-awake-while', () => ({ useKeepAwakeWhile: () => {} }));
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 42 }));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => phone.confirm }));
vi.mock('../../../../modules/video-cut/src', () => ({
  isVideoCutAvailable: () => true,
  isVideoEditAvailable: () => true,
}));
vi.mock('../../../lib/attempts/use-archive', () => ({
  useArchive: () => archive,
  useArchiveRevision: () => phone.revision,
}));
vi.mock('../use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ canWatch: true, canPost: phone.canPost }),
}));
vi.mock('../use-video-rules', () => ({
  useVideoRules: () => ({ rulesAccepted: phone.accepted, ask: phone.ask, sheet: null }),
}));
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
vi.mock('../use-place-to-post', () => ({
  usePlaceToPost: ({ target }: VideoDraft, { approved }: { approved: ApprovedPlace | null }) => {
    const { uuid } = target.climb;
    const logs = [climbLog('log-' + uuid, 0, { angle: 35 })];
    const isKnown = phone.known.includes(uuid);
    useEffect(() => {
      phone.lookedUp.add(uuid);
      phone.mostAtOnce = Math.max(phone.mostAtOnce, phone.lookedUp.size);
      return () => void phone.lookedUp.delete(uuid);
    }, [uuid]);
    const list = isKnown ? 'ready' : 'failed';
    return {
      target: approved?.log.target ?? { ...target, isHidden: false },
      board: phone.board,
      boardList: 'ready',
      isReady: true,
      problem: null,
      log: {
        on: isKnown ? { kind: 'log', log: logs[0] } : { kind: 'getting', hasFailed: true },
        choices: { list: phone.loading.includes(uuid) ? 'loading' : list, logs },
        isWaiting: false,
        audience: 'public',
        isChanged: phone.relogged.includes(uuid),
        approve: () => (phone.nameless.includes(uuid) ? null : (approved?.log ?? approvedLog(uuid, phone.logs[uuid]))),
      },
      isAsApproved: approved === null || !phone.movedOn.includes(uuid),
      sheet: null,
    };
  },
}));
vi.mock('../PostStep', () => ({
  PostStep: ({ edit: opened, place, step, savedTrim, approvedEdit, onward, problem, ...on }: Step) => {
    const [edit, setEdit] = useState(opened);
    const { startMs, endMs } = edit.trim;
    const isChanged = edit !== opened || place.log.isChanged;
    return (
      <section>
        <h1>{place.target.climb.name}</h1>
        {step ? <h2>{`${step.index} of ${step.total}`}</h2> : null}
        <p data-testid="trim">{`${startMs}-${endMs}`}</p>
        <p data-testid="saved">{savedTrim && `${savedTrim.startMs}-${savedTrim.endMs}`}</p>
        {on.look ? <p data-testid="look">{on.look}</p> : null}
        {problem ? <p role="alert">{problem}</p> : null}
        <button
          onClick={() => {
            setEdit({ ...edit, trim: { startMs: 2000, endMs: 10_000 } });
            if (approvedEdit) {
              on.onOther?.();
            }
          }}
        >
          trim it
        </button>
        <button onClick={() => on.onCropped?.({ focusX: 0.2, focusY: 0.5 })}>crop it</button>
        <button onClick={() => on.onCropped?.(null)}>show all of it</button>
        <button disabled={on.isPosting} onClick={() => on.onPost(edit, isChanged)}>
          {onward.label}
        </button>
        {step ? <button onClick={step.onLeaveOut}>Leave this one out</button> : null}
        {on.onBack ? <button onClick={() => on.onBack?.(edit, isChanged)}>back</button> : null}
        <button onClick={on.onClose}>{on.hasOtherChanges || isChanged ? 'cancel, after a question' : 'cancel'}</button>
      </section>
    );
  },
}));

import { climbLog } from '../../../dev/fixtures/climb-logs';
import type { VideoDraft } from '../open-post-video';
import PostSeveral from '../PostSeveral';

type Step = Parameters<typeof import('../PostStep').PostStep>[0];
export const OPEN: Partial<PrivacySettings> = { enabled: true, isPrivate: false, privacyRevision: 3 };
export const archive = {
  owner: 'climber',
  key: 'one',
  current: () => phone.current,
  uri: (id: string) => 'private-' + id,
  films: { hold: () => () => {} },
  update: async (id: string, changes: object) => phone.saveCrop(id, changes),
  sawEdit: async (seen: Attempt) => phone.sawEdit(seen.id),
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
/** Three sends on two climbs: c is another video of the climb that a is of. The others can't be posted. */
export const list = [
  clip('a'),
  clip('b'),
  clip('c', { climbUuid: 'a', climbName: 'Mountain a', angle: 40 }),
  clip('d', { outcome: 'try' }),
  clip('e', { postId: 'old' }),
];
const IDS = list.map(({ id }) => id);
export const onClose = vi.fn();
const settled = () => act(async () => {});
export const tap = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await settled();
};
export const page = () => screen.queryByRole('heading', { level: 1 })?.textContent ?? null;
export const step = () => screen.queryByRole('heading', { level: 2 })?.textContent ?? null;
export const trim = () => screen.getByTestId('trim').textContent;
export const savedTrim = () => screen.getByTestId('saved').textContent;
/** Why a page is there. */
export const look = () => screen.queryByTestId('look')?.textContent ?? null;
export const problem = () => screen.queryByRole('alert')?.textContent ?? null;
/** The rows after Post, as a screen reader says them. */
export const result = () => screen.queryByRole('list')?.textContent ?? null;
export const barTitle = () => screen.queryByTestId('sheet-top-bar-title')?.textContent ?? null;
/** The way forward of the page that shows. */
export const onward = () =>
  ['Next', 'Post', 'Post 2', 'Post 3'].find((name) => screen.queryByRole('button', { name })) ?? null;

/** The Post screen for these. `now` is what the archive says later. */
export async function open(clips: Attempt[] = list) {
  phone.clips = clips;
  const element = () => (
    <PostSeveral
      id="draft"
      several={{ archive, surface: 'saved', ids: IDS, climbName: 'Night Shift' }}
      onClose={onClose}
    />
  );
  const view = render(element());
  await settled();
  return {
    now: async (changed: Attempt[] = phone.clips) => {
      phone.clips = changed;
      act(() => phone.notify.forEach((listener) => listener()));
      view.rerender(element());
      await settled();
    },
  };
}
/** What the question said about who can watch, answered with a no unless a test says otherwise. */
export const question = async (name: string, answer = false) => {
  phone.confirm.mockClear();
  phone.confirm.mockResolvedValueOnce(answer);
  await tap(name);
  return phone.confirm.mock.lastCall?.[0].message?.split('\n\n').slice(0, -1);
};
export const batch = (call = 0) => {
  const started = phone.queue.mock.calls[call]?.[0];
  if (!started) {
    throw new Error('Nothing was posted');
  }
  return started;
};
/** The queue doesn't get to the end until the test says so. */
export function holdQueue() {
  const adding = Promise.withResolvers<void>();
  phone.queue.mockReturnValueOnce(adding.promise);
  return () => act(async () => adding.resolve());
}
export const EDITED: VideoEdit['trim'] = { startMs: 2000, endMs: 10_000 };

beforeEach(() => {
  resetNative();
  vi.resetAllMocks();
  Object.assign(phone, { focused: true, current: true, canPost: true, accepted: true, posts: [], opened: [] });
  Object.assign(phone, { account: OPEN, audiences: { 'log-a': 'public', 'log-b': 'public' }, gone: [] });
  Object.assign(phone, { logs: {}, movedOn: [], nameless: [], isMetered: true });
  Object.assign(phone, { known: [], relogged: [], board: null });
  Object.assign(phone, { loading: [], lookedUp: new Set(), mostAtOnce: 0 });
  Object.assign(archive, { uri: (id: string) => `private-${id}` });
  phone.asksAgain = async () => {};
  phone.confirm.mockResolvedValue(true);
  phone.mayFetch.mockResolvedValue(true);
  phone.queue.mockResolvedValue(undefined);
});
afterEach(cleanup);

export { phone };
