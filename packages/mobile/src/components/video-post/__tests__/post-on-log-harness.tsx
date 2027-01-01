import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, vi } from 'vitest';
import type { LogbookEntry, SaveTickOptions } from '@boardsesh/board-react';
import { defaultEdit } from '@boardsesh/video-edit';
import type { PrivacyAudience, PrivacySettings } from '@boardsesh/graphql/operations/privacy';
import type { NewPost } from '../../../lib/video-post/post-engine-io';
import type { PostJob } from '../../../lib/video-post/post-jobs';
import { addJobs, jobProblem, jobsLeft, resetJobs, tryJobAgain } from './fake-jobs';

// The Post screen with the logbook, the save, the account and the queue under it as fakes. Everything between
// them is real. Import this before anything of the app: it is what puts the stand-ins in place.

type Session = { id: string; startedAt: string; boardPath: string };
const { phone } = vi.hoisted(() => ({
  phone: {
    now: Date.UTC(2026, 11, 24, 20, 0),
    ids: 0,
    account: undefined as Partial<PrivacySettings> | undefined,
    logbook: [] as LogbookEntry[],
    /** The climbs that the server has answered about. */
    fetched: new Set<string>(),
    listFailed: false,
    /** Who can see each log. One that is not here has no answer yet. */
    audiences: {} as Record<string, PrivacyAudience>,
    /** Logs that the server says are not there. */
    gone: [] as string[],
    askedAudience: [] as unknown[],
    session: null as Session | null,
    /** Sessions that are over, and what the server says when it is asked about one. */
    past: {} as Record<string, Pick<Session, 'startedAt'>>,
    sessionOf(id: string | null): Pick<Session, 'startedAt'> | undefined {
      const isOn = id !== null && id === this.session?.id;
      return isOn ? (this.session ?? undefined) : this.past[id ?? ''];
    },
    askSession: async (_id: string): Promise<{ data?: unknown; isError: boolean }> => ({ data: null, isError: false }),
    isOffline: false,
    saves: [] as SaveTickOptions[],
    save: async (): Promise<unknown> => ({}),
    /** The climb is on a Spraywall, and nobody has sent it or given it a grade. */
    needsGrade: false,
    /** A large video waits for this before it goes anywhere. */
    copy: null as (() => Promise<void>) | null,
    /** Says that they picked another board. */
    pickBoard: () => {},
    posts: [] as NewPost[],
    post: async (): Promise<string> => 'one',
    invalidated: [] as unknown[],
    opened: '',
    isClosed: false,
  },
}));
vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('expo-crypto', () => ({ randomUUID: () => `new-${(phone.ids += 1)}` }));
vi.mock('expo-router', () => ({
  router: { push: ({ params }: { params: { id: string } }) => (phone.opened = params.id) },
  useIsFocused: () => true,
}));
vi.mock('@boardsesh/board-react', () => ({
  useLogbook: () => ({
    logbook: phone.logbook,
    fetchedUuids: phone.fetched,
    error: phone.listFailed ? new Error('offline') : null,
    refetch: () => {},
  }),
  useSaveTick: () => ({
    mutateAsync: (options: SaveTickOptions) => {
      phone.saves.push(options);
      return phone.save();
    },
  }),
}));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => phone.isOffline }));
vi.mock('../../../lib/analytics', () => ({ track: () => {} }));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../../../lib/connectivity/metered', () => ({ isMeteredNow: async () => true }));
vi.mock('../../../lib/clock', () => ({ nowMs: () => phone.now }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useBoardBySlug: () => ({ data: undefined }),
  useSessionSummary: (id: string | null) => ({
    data: phone.sessionOf(id),
    refetch: () => phone.askSession(id ?? ''),
  }),
}));
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({
  usePrivacySettings: () => ({ data: phone.account }),
  usePrivacySettingsNow: () => () => phone.account,
}));
vi.mock('../../../lib/graphql/hooks/use-resource-privacy', () => ({
  useContentAudience: (_type: string, uuid: string | undefined) => {
    phone.askedAudience.push(uuid);
    const audience = uuid === undefined ? undefined : phone.audiences[uuid];
    const isGone = uuid !== undefined && phone.gone.includes(uuid);
    return { data: audience && { audience, canEdit: true }, error: isGone ? serverError('NOT_FOUND') : null };
  },
}));
vi.mock('../../../lib/spray/spray-wall-registry', () => ({
  SPRAY_BOARD_NAME: 'spray',
  sprayWallUuidFor: () => undefined,
}));
vi.mock('../../../lib/temporary-share-image', () => ({ releaseClip: () => {} }));
vi.mock('../../../lib/video-post/phone-copy', () => ({
  isCopiedSmaller: () => phone.copy !== null,
  makeSmallerCopyHere: async (clip: object) => {
    await phone.copy?.();
    return { ...clip, isCut: true, release: () => {} };
  },
}));
vi.mock('../../../lib/video-post/use-video-posts', () => ({
  videoPostActions: {
    add: (jobs: PostJob[]) => addJobs(jobs),
    post: (input: NewPost) => {
      phone.posts.push(input);
      return phone.post();
    },
  },
}));
vi.mock('../../../providers/queue/queue-contexts', async () => {
  const { createContext } = await import('react');
  return {
    // Read once for each page, and every test opens its own.
    QueueSessionIdContext: createContext({
      get sessionId() {
        return phone.session?.id ?? null;
      },
    }),
    useSessionBoardPath: () => phone.session?.boardPath ?? '',
  };
});
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../play-drawer/use-spray-tick-stats', () => ({
  useSprayTickStats: ({ visible }: { visible: boolean }) => ({ requiresGrade: visible && phone.needsGrade }),
}));
vi.mock('../use-board-to-post', () => ({
  useBoardToPost: (_target: unknown, _tickUuid: string | null, onPicked: () => void) => {
    phone.pickBoard = onPicked;
    return {
      board: { uuid: 'board-1' },
      boardName: 'kilter',
      list: 'ready',
      isOpen: false,
      isLeftOpen: false,
      choices: null,
    };
  },
}));
vi.mock('../use-is-hidden', () => ({ useIsHidden: () => false }));
vi.mock('../use-pick-video-to-post', () => ({ usePickVideoToPost: () => 'hidden' }));
vi.mock('../GettingVideo', () => ({ GettingVideo: () => null }));
vi.mock('../../privacy/ContentAudienceControl', () => ({
  ContentAudienceControl: ({ entityId }: { entityId: string }) => <p>{`who can see ${entityId}`}</p>,
}));
vi.mock('../../privacy/PublicationAudiencePicker', () => ({
  PublicationAudiencePicker: ({ privacy }: { privacy: { chooseAudience: (next: PrivacyAudience) => void } }) => (
    <>
      <button onClick={() => privacy.chooseAudience('only_me')}>Only me</button>
      <button onClick={() => privacy.chooseAudience('followers')}>Followers</button>
    </>
  ),
}));
vi.mock('../../ActivityIndicator', async () => (await import('./fake-native')).controls.ActivityIndicator);
vi.mock('../../Icon', async () => (await import('./fake-native')).controls.Icon);
vi.mock('../../InlineSheetError', async () => (await import('./fake-native')).controls.InlineSheetError);
vi.mock('../../InsetGroupedActionRow', async () => (await import('./fake-native')).controls.InsetGroupedActionRow);
vi.mock('../../InsetGroupedList', async () => (await import('./fake-native')).controls.InsetGroupedList);
vi.mock('../../ModalSheet', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.ModalSheet);
vi.mock('../../PressableSurface', async () => (await import('./fake-native')).controls.PressableSurface);
vi.mock('../../RadioGroup', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.RadioGroup);
vi.mock('../../ReadableColumn', async () => (await import('./fake-native')).controls.ReadableColumn);
vi.mock('../../SegmentedControl', async () => (await import('./fake-native')).controls.SegmentedControl);
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../Stepper', () => ({
  Stepper: ({ label, value, onChange }: { label: string; value: number; onChange: (next: number) => void }) => (
    <button onClick={() => onChange(value + 1)}>{`${label}: ${value}`}</button>
  ),
}));
vi.mock('../../Text', async () => (await import('./fake-native')).controls.Text);
vi.mock('../../ArtRow', async () => (await import('./fake-native')).controls.ArtRow);
vi.mock('../../BottomActionBar', async () => (await import('./fake-native')).controls.BottomActionBar);
vi.mock('../use-press-guard', async (original) => (await import('./fake-native')).controls.pressGuard(original));
vi.mock('../../NavigationChevron', async () => (await import('./fake-native')).controls.NavigationChevron);
vi.mock('../StillOfEdit', () => ({ StillOfEdit: () => null }));
vi.mock('../use-climb-caption', async () => (await import('./fake-native')).controls.ClimbCaption);
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: () => {} }));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchive: () => null }));
vi.mock('../../SectionHeader', () => ({ SectionHeader: ({ title }: { title: string }) => <h4>{title}</h4> }));
vi.mock('../../create-climb/use-create-climb-presentation', () => ({ useCreateClimbPresentation: () => 'cover' }));
vi.mock('../../../hooks/use-keep-awake-while', () => ({ useKeepAwakeWhile: () => {} }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
// The look at the video has tests of its own. What it says here is the log and who can watch, and it only leads on.
vi.mock('../PostStep', () => ({ PostStep: LookPage }));
function LookPage({ place, onNext }: Pick<Parameters<typeof import('../PostStep').PostStep>[0], 'place' | 'onNext'>) {
  const line = useLogLine(place.log.on);
  const { angle } = place.target.climb;
  return (
    <section>
      <p data-testid="look-place">{[line, `${angle}°`, (place as PlaceToPost).watchers].join(' · ')}</p>
      {place.problem ? <p role="alert">{place.problem}</p> : null}
      {place.onChange ? <button onClick={place.onChange}>Change log</button> : null}
      <button disabled={!place.isSettled} onClick={() => onNext(defaultEdit(19_000), false)}>
        Next
      </button>
    </section>
  );
}

import { climbLog } from '../../../dev/fixtures/climb-logs';
import { openPostVideo, type VideoDraft } from '../open-post-video';
import { PostVideoScreen } from '../PostVideoScreen';
import { approvedPlace } from '../approved-place';
import { useLogLine } from '../log-on-post';
import { NewLogStatus, NewLogTries } from '../NewLogForm';
import { usePlaceToPost, type ApprovedPlace, type PlaceToPost } from '../use-place-to-post';

export { phone };
export const HOUR = 60 * 60_000;
export const OPEN: Partial<PrivacySettings> = { enabled: true, isPrivate: false, privacyRevision: 3 };
export const log = (uuid: string, hoursAgo: number, changes: Partial<LogbookEntry> = {}) =>
  climbLog(uuid, hoursAgo, { climb_uuid: 'abc', ...changes });
export const serverError = (code: string) =>
  Object.assign(new Error('refused'), { response: { errors: [{ message: 'no', extensions: { code } }] } });

export const settled = () =>
  act(async () => {
    await vi.dynamicImportSettled();
    await new Promise((resolve) => setTimeout(resolve));
  });
let client: QueryClient;
function Page() {
  return (
    <QueryClientProvider client={client}>
      <PostVideoScreen id={phone.opened} onClose={() => (phone.isClosed = true)} />
    </QueryClientProvider>
  );
}
const draftOf = (
  filmedHoursAgo: number | null,
  target: Partial<VideoDraft['target']>,
  undated?: VideoDraft['undated'],
): VideoDraft => ({
  target: {
    climb: { boardName: 'kilter', uuid: 'abc', name: 'The Slab', angle: 40, isMirror: false },
    layoutId: 1,
    difficulty: '6a/V3',
    isHidden: false,
    sticker: null,
    caption: '',
    ...target,
  },
  video: { uri: 'try.mov', seconds: 19, width: 1080, height: 1920, bytes: 1 },
  bytes: 1,
  filmedMs: filmedHoursAgo === null ? null : phone.now - filmedHoursAgo * HOUR,
  ...(undated && { undated }),
});
/** The Post screen, for a video that was filmed so many hours ago, or whenever, on its last page if that is there. */
export async function open(
  filmedHoursAgo: number | null,
  target: Partial<VideoDraft['target']> = {},
  undated?: VideoDraft['undated'],
) {
  openPostVideo(draftOf(filmedHoursAgo, target, undated));
  phone.isClosed = false;
  resetJobs();
  const view = render(<Page />);
  await settled();
  await goOn();
  return { again: () => view.rerender(<Page />) };
}

type OneOfSeveralProps = { draft: VideoDraft; approved: ApprovedPlace | null; onNext: (place: ApprovedPlace) => void };
/** The page of one of several sends, as far as its log goes. */
function OneOfSeveral({ draft, approved, onNext }: OneOfSeveralProps) {
  const place = usePlaceToPost(draft, { approved });
  const next = () => {
    const chosen = approvedPlace(place);
    if (chosen) {
      onNext(chosen);
    }
  };
  return (
    <>
      <LookPage place={place} onNext={next} />
      {place.newLog ? <NewLogStatus {...place.newLog} /> : null}
      {place.newLog && place.newLog.form.status !== 'flash' ? <NewLogTries {...place.newLog} /> : null}
      <i data-testid="can-post">{String(place.isReady)}</i>
      <i data-testid="log-edit">{place.log.isChanged ? 'theirs' : 'as opened'}</i>
      <output>{place.isAsApproved ? 'as approved' : 'changed'}</output>
      {place.sheet}
    </>
  );
}
export async function openOneOfSeveral(
  filmedHoursAgo: number,
  target: Partial<VideoDraft['target']>,
  approved: ApprovedPlace | null,
  onNext: (place: ApprovedPlace) => void,
) {
  const draft = draftOf(filmedHoursAgo, target);
  const page = () => (
    <QueryClientProvider client={client}>
      <OneOfSeveral draft={draft} approved={approved} onNext={onNext} />
    </QueryClientProvider>
  );
  const view = render(page());
  await settled();
  return { again: () => view.rerender(page()) };
}
const words = (testId: string) => screen.queryByTestId(testId)?.textContent ?? null;
const isOnLook = () => words('look-place') !== null;
/** The log, and who can watch because of it, on the page that is up. Only the look has the angle. */
export const row = () => words('look-place') ?? `${logLine()} · ${words('details-watchers')}`;
/** The line under the climb on the last page. */
const logLine = () => screen.getByTestId(/^details-send-/).querySelector('span')?.textContent ?? '';
/** Opens the sheet with the logs and who can watch, from the menu on the look. */
export const change = async () => {
  if (!isOnLook()) {
    await tap('back');
  }
  await tap('Change log');
};
/** To the last page, when nothing is in the way of that. */
export const goOn = async () => {
  if (isOnLook() && !screen.getByRole<HTMLButtonElement>('button', { name: 'Next' }).disabled) {
    await tap('Next');
  }
};
/** On the last page. */
export const tapPost = async () => {
  await goOn();
  await tap('Post');
};
export const closeSheet = () => tap('close');
export const tap = async (name: string | RegExp, role = 'button') => {
  fireEvent.click(screen.getByRole(role, { name }));
  await settled();
};
/** The way forward of the page that is up. */
export const post = () => screen.getByRole<HTMLButtonElement>('button', { name: /^(Next|Post)$/ });
/** The screen is gone, and the queue has the video. */
export const isSent = () => phone.isClosed && phone.posts.length > 0 && jobsLeft().length === 0;
/** Why it is not in the queue, in words. */
export const problem = jobProblem;
export const tryAgain = async () => {
  tryJobAgain();
  await settled();
};

beforeEach(() => {
  client = new QueryClient();
  vi.spyOn(client, 'invalidateQueries').mockImplementation(async (filter) => {
    phone.invalidated.push(filter?.queryKey);
  });
  Object.assign(phone, {
    ids: 0,
    account: OPEN,
    logbook: [],
    fetched: new Set(['abc']),
    listFailed: false,
    audiences: {},
    gone: [],
    askedAudience: [],
    session: null,
    past: {},
    askSession: async () => ({ data: null, isError: false }),
    isOffline: false,
    saves: [],
    save: async () => ({}),
    needsGrade: false,
    copy: null,
    posts: [],
    post: async () => 'one',
    invalidated: [],
  });
});
afterEach(cleanup);
