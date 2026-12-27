import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { VideoPlayer } from 'expo-video';
import { afterEach, beforeEach, vi } from 'vitest';
import type { LogbookEntry, SaveTickOptions } from '@boardsesh/board-react';
import type { UpdateTickVariables } from '@boardsesh/graphql/operations';
import { defaultEdit } from '@boardsesh/video-edit';
import type { PrivacyAudience, PrivacySettings } from '@boardsesh/graphql/operations/privacy';
import type { NewPost } from '../../../lib/video-post/post-engine-io';
import type { SentVideo } from '../use-posting';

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
    isOffline: false,
    saves: [] as SaveTickOptions[],
    save: async (): Promise<unknown> => ({}),
    updates: [] as UpdateTickVariables[],
    update: async (): Promise<unknown> => ({}),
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
    /** How the climb was up, as the step after posting has it. */
    sentAngle: null as number | null,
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
  useUpdateTick: () => ({
    mutateAsync: (change: UpdateTickVariables) => {
      phone.updates.push(change);
      return phone.update();
    },
  }),
}));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => phone.isOffline }));
vi.mock('../../../lib/analytics', () => ({ track: () => {} }));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../../../lib/clock', () => ({ nowMs: () => phone.now }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useBoardBySlug: () => ({ data: undefined }),
  useSessionSummary: (id: string | null) => ({ data: id === null ? undefined : phone.session }),
}));
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({ usePrivacySettings: () => ({ data: phone.account }) }));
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
  useBoardToPost: (_target: unknown, onPicked: () => void) => {
    phone.pickBoard = onPicked;
    return { boardUuid: 'board-1', row: null, sheet: null };
  },
}));
vi.mock('../ArchiveDraft', () => ({
  default: ({ source, children }: { source: object; children: (source: object) => unknown }) => children(source),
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
vi.mock('../EditPanel', () => ({ EditPanel: () => null }));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V3' }) }));
vi.mock('../../create-climb/use-create-climb-presentation', () => ({ useCreateClimbPresentation: () => 'cover' }));
vi.mock('../../../hooks/use-keep-awake-while', () => ({ useKeepAwakeWhile: () => {} }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
// The preview and the trim have tests of their own. The form around them is the real one.
vi.mock('../PostStep', async () => {
  const { PostForm } = await import('../PostForm');
  type Step = Parameters<typeof import('../PostStep').PostStep>[0];
  const player = { generateThumbnailsAsync: async () => [] } as unknown as VideoPlayer;
  const nothing = () => {};
  return {
    PostStep: ({ draft, audience, log, board, isPosting, problem, onPost }: Step) => (
      <PostForm
        target={draft.target}
        audience={audience}
        log={log}
        board={board}
        clipMs={19_000}
        editor={null as never}
        playback={null as never}
        reel={{ state: 'no-instagram', plan: { cut: false, extra: 'none', fit: 'ok' }, hasStickers: false }}
        video={null}
        stills={() => null}
        isPosting={isPosting}
        making={null}
        onCrop={null}
        problem={typeof problem === 'object' ? (problem?.words ?? null) : problem}
        onCancel={nothing}
        onEdit={null}
        selecting={draft.archive?.batch?.kind === 'select'}
        onPost={() => onPost(defaultEdit(19_000), player)}
      />
    ),
  };
});
// What it says about a video that is up comes from the server, and has a test of its own.
vi.mock('../SentStep', () => ({
  SentStep: ({ sent, draft }: { sent: SentVideo; draft: VideoDraft }) => {
    phone.sentAngle = draft.target.climb.angle;
    return <h1>{`sent, ${sent.log.audience}`}</h1>;
  },
}));

import { climbLog } from '../../../dev/fixtures/climb-logs';
import { openPostVideo, type VideoDraft } from '../open-post-video';
import { PostVideoScreen } from '../PostVideoScreen';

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
      <PostVideoScreen id={phone.opened} onClose={() => {}} />
    </QueryClientProvider>
  );
}
/** The Post screen, for a video that was filmed so many hours ago, or whenever. */
export async function open(
  filmedHoursAgo: number | null,
  target: Partial<VideoDraft['target']> = {},
  archive?: VideoDraft['archive'],
) {
  openPostVideo({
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
    archive,
  });
  const view = render(<Page />);
  await settled();
  return { again: () => view.rerender(<Page />) };
}
export const row = () => screen.getByTestId('post-log').textContent;
export const who = () => screen.getByTestId('post-audience').textContent;
export const bar = () => screen.queryByTestId('sheet-top-bar-subtitle')?.textContent;
export const tap = async (name: string | RegExp, role = 'button') => {
  fireEvent.click(screen.getByRole(role, { name }));
  await settled();
};
export const post = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Post' });
export const sent = () => screen.queryByRole('heading')?.textContent ?? null;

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
    isOffline: false,
    saves: [],
    save: async () => ({}),
    updates: [],
    update: async () => ({}),
    needsGrade: false,
    copy: null,
    posts: [],
    post: async () => 'one',
    invalidated: [],
  });
});
afterEach(cleanup);

/** As this machine writes it. */
export function timeOf(hoursAgo: number) {
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(phone.now - hoursAgo * HOUR);
}
