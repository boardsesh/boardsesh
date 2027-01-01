import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { afterEach, beforeEach, vi } from 'vitest';
import type { ChooseOptions } from '../../../providers/dialog-provider';
import type { Archive } from '../../../lib/attempts/use-archive';
import type { Attempt } from '../../../lib/attempts/types';
import type { JobProblem } from '../../../lib/video-post/post-jobs';
import type { ApprovedSend } from '../../../lib/video-post/send-batch';
import { eligibleSend } from '../../../lib/video-post/eligible-send';
import { sendsByClimb } from '../../../lib/video-post/send-selection';
import type { PrivacyAudience, PrivacySettings } from '@boardsesh/graphql/operations/privacy';
import type { VideoEdit } from '@boardsesh/video-edit';
import type { ClimbVideoBoard } from '../../../lib/video-post/climb-video-requests';
import type { ApprovedLog } from '../use-log-to-post';
import { LastAttempt } from '../LastAttempt';
import type { sendJobs } from '../send-jobs';
import type { ApprovedPlace } from '../use-place-to-post';
import { resetNative } from './fake-native';

// Several sends on their way to Boardsesh. The trim, the log and the board of a page have tests of their own, so a
// page is a few buttons here, and what they hand over and what the server says about logs are fakes too. Import this before
// anything of the app: it is what puts the stand-ins in place.

type PostChoice = 'now' | 'wifi' | 'cancel';
type Answers = { audience?: PrivacyAudience; isGone: boolean }[];
type HandedOver = Pick<Parameters<typeof sendJobs>[0], 'generation' | 'askLogs' | 'waitForWifi'> & {
  send: ApprovedSend;
  problem?: JobProblem;
};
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
    /** Its answer is the way back. */
    callAttempt: vi.fn<(archive: unknown, id: string) => Promise<() => Promise<boolean>>>(),
    /** What the bar of the page that shows leads to, and whether that page has their yes. */
    leading: 'close' as 'close' | 'back',
    approved: false,
    /** Everything that a yes handed over, in one call. */
    add: vi.fn<(jobs: HandedOver[]) => void>(),
    choose: vi.fn<(question: ChooseOptions<PostChoice>) => Promise<PostChoice>>(),
    confirm: vi.fn<(question: { title: string; message?: string }) => Promise<boolean>>(),
    ask: vi.fn<(done: () => void) => void>(),
    mayFetch: vi.fn<() => Promise<boolean>>(),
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
vi.mock('../../ArtRow', async () => (await import('./fake-native')).controls.ArtRow);
vi.mock('../../BottomActionBar', async () => (await import('./fake-native')).controls.BottomActionBar);
vi.mock('../use-press-guard', async (original) => (await import('./fake-native')).controls.pressGuard(original));
vi.mock('../../Icon', async () => (await import('./fake-native')).controls.Icon);
vi.mock('../../NavigationChevron', async () => (await import('./fake-native')).controls.NavigationChevron);
vi.mock('../../InlineSheetError', async () => (await import('./fake-native')).controls.InlineSheetError);
vi.mock('../../InsetGroupedActionRow', async () => (await import('./fake-native')).controls.InsetGroupedActionRow);
vi.mock('../../InsetGroupedList', async () => (await import('./fake-native')).controls.InsetGroupedList);
vi.mock('../../PressableSurface', async () => (await import('./fake-native')).controls.PressableSurface);
vi.mock('../../ReadableColumn', async () => (await import('./fake-native')).controls.ReadableColumn);
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../TextAction', async () => (await import('./fake-native')).controls.TextAction);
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
  return { useMayFetch: () => mayFetch, useBatchFetchPermission: () => () => mayFetch };
});
vi.mock('../../attempts/use-saved-clips', () => ({ useSavedClips: vi.fn(() => phone.clips) }));
vi.mock('../../../lib/connectivity/metered', () => ({ useIsMetered: () => phone.isMetered, isMeteredNow: vi.fn() }));
vi.mock('../../../lib/video-post/kept-videos', () => ({ keptVideos: { sizeOf: () => 48_000_000 } }));
vi.mock('../../../hooks/use-keep-awake-while', () => ({ useKeepAwakeWhile: () => {} }));
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 42 }));
vi.mock('../../../providers/dialog-provider', () => ({
  useConfirm: () => phone.confirm,
  useChoose: () => phone.choose,
}));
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
vi.mock('../../../lib/video-post/video-posts', () => ({ videoPosts: {}, postViews: { all: () => [] } }));
vi.mock('../../../lib/video-post/climb-video-requests', () => ({}));
vi.mock('../../../lib/video-post/use-video-posts', () => ({ videoPostActions: { add: phone.add } }));
vi.mock('../../../lib/attempts/published-attempt', () => ({}));
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({
  usePrivacySettings: () => ({ data: phone.account }),
  usePrivacySettingsNow: () => () => phone.account,
}));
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
vi.mock('../use-climb-caption', async () => (await import('./fake-native')).controls.ClimbCaption);
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: () => {} }));
vi.mock('../../../lib/attempts/import-pipeline/attempt-after-all', () => ({ callAttempt: phone.callAttempt }));
vi.mock('../send-jobs', () => ({
  sendJobs: ({ sends, generation, askLogs, waitForWifi }: Parameters<typeof sendJobs>[0]): HandedOver[] =>
    sends.map((send) => ({ send: send as ApprovedSend, generation, askLogs, waitForWifi })),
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
    const isMoved = approved !== null && phone.movedOn.includes(uuid);
    return {
      target: approved?.log.target ?? { ...target, isHidden: false },
      board: phone.board,
      wallSize: null,
      boardList: 'ready',
      isBoardOpen: false,
      isBoardLeftOpen: false,
      boardName: 'kilter',
      boards: phone.board && {
        list: 'ready',
        boards: [phone.board],
        chosenUuid: phone.board.uuid,
        onPick: () => {},
        onPickSize: () => {},
        onAskAgain: () => {},
      },
      watchers: 'Everyone can watch',
      picker: null,
      onChange: () => {},
      newLog: null,
      isSettled: true,
      needsAnswer: false,
      isReady: true,
      problem: null,
      log: {
        on: isKnown || approved ? { kind: 'log', log: logs[0] } : { kind: 'getting', hasFailed: true },
        choices: {
          list: phone.loading.includes(uuid) ? 'loading' : list,
          logs,
          chosenUuid: isMoved ? 'moved' : (approved?.log.uuid ?? approved?.log.newUuid),
        },
        isWaiting: false,
        audience: 'public',
        isChanged: phone.relogged.includes(uuid),
        approve: () => (phone.nameless.includes(uuid) ? null : (approved?.log ?? approvedLog(uuid, phone.logs[uuid]))),
      },
      isAsApproved: !isMoved,
      sheet: null,
    };
  },
}));
vi.mock('../PostStep', () => ({
  PostStep: ({ edit: opened, place, title, savedTrim, approvedEdit, problem, look, menu, ...on }: Step) => {
    const [edit, setEdit] = useState(opened);
    const latest = useRef(opened);
    const { onPauseEdit } = on;
    useLayoutEffect(
      () => () => {
        if (latest.current !== opened) {
          onPauseEdit?.(latest.current);
        }
      },
      [onPauseEdit, opened],
    );
    const { startMs, endMs } = edit.trim;
    const isChanged = edit !== opened || place.log.isChanged;
    Object.assign(phone, { leading: on.onBack ? 'back' : 'close', approved: !!approvedEdit });
    return (
      <section>
        {on.lastAttempt ? (
          <LastAttempt
            hasFailed={on.lastAttempt.hasFailed}
            onUndo={() => on.lastAttempt?.onUndo(latest.current, isChanged)}
          />
        ) : null}
        <h1>{place.target.climb.name}</h1>
        {title ? <h2>{title}</h2> : null}
        <p data-testid="trim">{`${startMs}-${endMs}`}</p>
        <p data-testid="saved">{savedTrim && `${savedTrim.startMs}-${savedTrim.endMs}`}</p>
        {on.needsCrop ? <p data-testid="needs-crop" /> : null}
        {look ? <p data-testid="look">{look.words}</p> : null}
        {problem ? <p role="alert">{problem}</p> : null}
        <button
          onClick={() => {
            const trimmed = { ...edit, trim: { startMs: 2000, endMs: 10_000 } };
            setEdit(trimmed);
            latest.current = trimmed;
            if (approvedEdit) {
              on.onOther?.();
            }
          }}
        >
          trim it
        </button>
        <button onClick={() => on.onCropped?.({ focusX: 0.2, focusY: 0.5 })}>crop it</button>
        <button onClick={() => on.onCropped?.(null)}>show all of it</button>
        <button disabled={on.isPosting} onClick={() => on.onNext(edit, isChanged)}>
          {on.isFiledForThem && !approvedEdit ? 'It’s my send' : 'Next'}
        </button>
        {menu.onLeaveOut ? <button onClick={menu.onLeaveOut}>Leave this one out</button> : null}
        {menu.onAttempt ? <button onClick={menu.onAttempt}>It was an attempt</button> : null}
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
  run: (work: () => Promise<unknown>) => work(),
  catalog: { byIds: async (ids: readonly string[]) => phone.clips.filter((clip) => ids.includes(clip.id)) },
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
export const needsCrop = () => screen.queryByTestId('needs-crop') !== null;
/** The last page: the sends, and then who can watch them and the board. */
export const lists = () => screen.queryAllByRole('list').map(({ textContent }) => textContent);
export const result = () => lists()[0] ?? null;
export const barTitle = () => screen.queryByTestId('sheet-top-bar-title')?.textContent ?? null;
/** The way forward of the page that shows. */
export const onward = () =>
  ['It’s my send', 'Next', 'Post', 'Post 2', 'Post 3'].find((name) => screen.queryByRole('button', { name })) ?? null;

/** The Post screen for these. `now` is what the archive says later. */
export async function open(clips: Attempt[] = list, alternateIds?: readonly string[]) {
  phone.clips = clips;
  const ids = clips.map(({ id }) => id);
  const firstChoices = sendsByClimb(clips.filter((clip) => eligibleSend(clip) && !alternateIds?.includes(clip.id)));
  const element = () => (
    <PostSeveral
      id="draft"
      several={{
        archive,
        surface: alternateIds ? 'library' : 'saved',
        ids,
        firstChoices,
        climbName: 'Night Shift',
      }}
      onClose={onClose}
    />
  );
  const view = render(element());
  await settled();
  return {
    now: async (changed: Attempt[] = phone.clips) => {
      phone.clips = changed;
      view.rerender(element());
      await settled();
    },
  };
}
/** Goes on with every page that is up, saying yes to each, until the page about all of them. */
export async function agree() {
  for (let name = onward(); name === 'Next' || name === 'It’s my send'; name = onward()) {
    await tap(name);
  }
}
/** Cancel the upload and return what the question said about who can watch. */
export const question = async (name: string) => {
  phone.choose.mockClear();
  phone.choose.mockResolvedValueOnce('cancel');
  await tap(name);
  return phone.choose.mock.lastCall?.[0].message?.split('\n\n').slice(0, -1);
};
/** What a yes handed over. `left` are the ones that show as failed at once. */
export const batch = (call = 0) => {
  const jobs = phone.add.mock.calls[call]?.[0];
  if (!jobs) {
    throw new Error('Nothing was posted');
  }
  const [{ generation, askLogs }] = jobs;
  return {
    waits: jobs.map(({ waitForWifi }) => waitForWifi),
    selected: jobs.filter(({ problem }) => !problem).map(({ send }) => send),
    left: jobs.flatMap(({ send, problem }) => (problem ? { id: send.attempt.id, ...problem } : [])),
    generation,
    askLogs,
  };
};
export const EDITED: VideoEdit['trim'] = { startMs: 2000, endMs: 10_000 };

beforeEach(() => {
  resetNative();
  vi.resetAllMocks();
  Object.assign(phone, { focused: true, current: true, canPost: true, accepted: true });
  Object.assign(phone, { account: OPEN, audiences: { 'log-a': 'public', 'log-b': 'public' }, gone: [] });
  Object.assign(phone, { logs: {}, movedOn: [], nameless: [], isMetered: true });
  Object.assign(phone, { known: [], relogged: [], board: null });
  Object.assign(phone, { loading: [], lookedUp: new Set(), mostAtOnce: 0 });
  Object.assign(archive, { uri: (id: string) => `private-${id}` });
  phone.asksAgain = async () => {};
  phone.confirm.mockResolvedValue(true);
  phone.choose.mockResolvedValue('now');
  phone.mayFetch.mockResolvedValue(true);
  phone.callAttempt.mockResolvedValue(async () => true);
});
afterEach(cleanup);

export { phone };
