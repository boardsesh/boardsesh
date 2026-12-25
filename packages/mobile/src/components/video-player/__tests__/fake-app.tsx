import type { ComponentProps, ReactNode } from 'react';
import type { ShownVideo } from '../../../lib/climb-videos/shown-video';
import type { VideoFile } from '../../../lib/climb-videos/video-file';
import type { ClimbVideo } from '../../../lib/video-post/climb-video-requests';
import type { PostView } from '../../../lib/video-post/post-views';
import type { CompareTopBarProps } from '../../video-compare/CompareTopBar';
import type { PageParts } from '../FeedPage';
import type { PageScrubber } from '../PageScrubber';

type Question = { title: string; message?: string; confirmLabel: string };
type Get = { id: string; use: (file: VideoFile) => Promise<void> };

type TrustRequest =
  | 'setClimbVideoBoard'
  | 'climbVideoBoards'
  | 'reportClimbVideo'
  | 'appealClimbVideo'
  | 'removeClimbVideoFromWall'
  | 'blockUser'
  | 'unblockUser';

const untouched = () => ({
  account: 1,
  focused: true,
  /** This phone's queue, and the server's list for the climb. */
  posts: [] as PostView[],
  rows: [] as ClimbVideo[],
  askedForRows: [] as boolean[],
  links: async (): Promise<unknown> => null,
  linksAsked: 0,
  deleted: [] as string[],
  remove: async () => true as unknown,
  done: [] as string[],
  asked: [] as Question[],
  answers: [] as boolean[],
  /** Downloads that were asked for. A test ends them by hand. */
  gets: [] as Get[],
  /** Where the app went from here. */
  pushed: [] as unknown[],
  isGetting: false,
  compare: null as (() => void) | null,
  reel: null as Record<string, unknown> | null,
  shared: [] as unknown[],
  dismissed: 'dismissed',
  still: null as string | null,
  me: { username: 'Robin', avatarUrl: 'robin.jpg' },
  isOffline: false,
  reduceMotion: false,
  screenReader: false,
  /** Whether this phone knows the climb, and the line and place its sheet was opened with. */
  knowsClimb: true,
  climbSheet: null as { line: string; place: string | null } | null,
  /** What only has an OK. */
  told: [] as string[],
  /** The words under those, in the same order. */
  toldAbout: [] as (string | undefined)[],
  /** What was asked of the server about reports and blocks, and how each of them ends. */
  sent: [] as unknown[][],
  toldSentry: [] as unknown[],
  server: {} as Partial<Record<TrustRequest, () => Promise<unknown>>>,
  wall: null as { uuid: string; name: string; ownerId: string } | null,
});

/** What the player's tests read back from the app around it, and what they set in it. */
export const app = untouched();
export const resetApp = () => void Object.assign(app, untouched());

const request =
  (name: TrustRequest) =>
  async (...asked: unknown[]) => {
    app.sent.push([name, ...asked]);
    return (await app.server[name]?.()) ?? true;
  };

/** A page with only its buttons and words. `stage` is there when it is somebody's page, and not an empty one. */
const Page = ({ names, menu, onClose, words, plays }: PageParts & { words?: string; plays?: boolean }) => (
  <>
    <button onClick={onClose}>Close</button>
    {menu.map(({ label, onSelect }) => (
      <button key={label} onClick={onSelect}>
        {label}
      </button>
    ))}
    {names ? (
      <div data-testid="stage" data-plays={plays || undefined}>
        {words}
      </div>
    ) : null}
    {names}
  </>
);

/** Stand-ins for the modules around the player, by what they are. */
export const modules = {
  me: { usePartyProfile: () => app.me },
  authStore: {
    captureAuthCredentialGeneration: () => app.account,
    isAuthCredentialGenerationCurrent: (generation: number) => generation === app.account,
  },
  requests: {
    climbVideoPlayback: () => {
      app.linksAsked += 1;
      return app.links();
    },
    climbVideoBoards: request('climbVideoBoards'),
    setClimbVideoBoard: request('setClimbVideoBoard'),
    deleteClimbVideo: (id: string) => {
      app.deleted.push(id);
      return app.remove();
    },
  },
  posts: {
    useVideoPost: (id: string) => app.posts.find((post) => post.id === id) ?? null,
    useVideoPosts: () => app.posts,
    videoPostActions: {
      discard: (id: string) => app.done.push(`discard ${id}`),
      allowMobileData: (id: string) => app.done.push(`mobile data for ${id}`),
      tryAgain: (id: string) => {
        app.done.push(`again ${id}`);
        return 'video-2';
      },
    },
  },
  hosted: {
    useHostedOnClimb: (_board: string, _climb: string, enabled: boolean) => {
      app.askedForRows.push(enabled);
      return { rows: enabled ? app.rows : [] };
    },
  },
  getVideo: {
    useGetVideo: () => ({
      isGetting: app.isGetting,
      cancel: () => app.done.push('stop the download'),
      get: async (id: string, use: Get['use']) => void app.gets.push({ id, use }),
    }),
  },
  dialogs: {
    useConfirm: () => async (question: Question) => {
      app.asked.push(question);
      return app.answers.shift() ?? false;
    },
    useChoose: () => async (words: { title: string; message?: string }) => {
      app.told.push(words.title);
      app.toldAbout.push(words.message);
    },
  },
  reportRequests: {
    reportClimbVideo: request('reportClimbVideo'),
    appealClimbVideo: request('appealClimbVideo'),
    removeClimbVideoFromWall: request('removeClimbVideoFromWall'),
  },
  blockRequests: { blockUser: request('blockUser'), unblockUser: request('unblockUser') },
  walls: {
    useSprayWallForActions: (layoutId: number | null) =>
      layoutId !== null && app.wall
        ? { wallUuid: app.wall.uuid, whereabouts: { ownerId: app.wall.ownerId } }
        : undefined,
  },
  boards: {
    useBoard: (uuid: string | null) => ({ data: uuid !== null && app.wall ? { name: app.wall.name } : undefined }),
  },
  /** So has Change board. */
  changeBoard: {
    useChangeBoard: ({ board, isMine, stage }: ShownVideo) => ({
      board,
      open: isMine && stage.kind === 'live' ? () => app.done.push('change the board') : null,
      isOpen: false,
      sheet: null,
    }),
  },
  /** Report, Block and the rest have a test of their own, which leaves this one out. */
  trust: {
    useVideoTrust: () => ({
      report: null,
      block: null,
      takeOffWall: null,
      seeWhy: () => app.done.push('see why'),
      seeRules: () => app.done.push('see the rules'),
      working: null,
      isHidden: false,
      isCovered: false,
      sheets: null,
    }),
  },
  topBar: {
    CompareTopBar: ({ title, subtitle, menu, onClose }: CompareTopBarProps) => (
      <header>
        <h1>{title}</h1>
        <h2>{subtitle}</h2>
        <button onClick={onClose}>Close</button>
        {menu.map(({ label, onSelect }) => (
          <button key={label} onClick={onSelect}>
            {label}
          </button>
        ))}
      </header>
    ),
  },
  chrome: {
    ChromeIconButton: ({ accessibilityLabel, onPress }: { accessibilityLabel: string; onPress: () => void }) => (
      <button onClick={onPress}>{accessibilityLabel}</button>
    ),
  },
  /** The climb of the video. What can be done with it has a test of its own. */
  climb: {
    RailClimb: {
      RailClimb: ({ onPress }: { onPress: () => void }) => <i data-testid="climb picture" onClick={onPress} />,
    },
    lookup: {
      useVideoClimb: (_climb: object, _from: object, isWanted: boolean) => (isWanted && app.knowsClimb ? {} : null),
    },
    sheet: {
      useClimbSheet: ({ known, line, place }: { known: object | null; line: string; place: string | null }) => {
        app.climbSheet = { line, place };
        return { open: known ? () => app.done.push('open the climb') : null, isOpen: false, sheet: null };
      },
    },
  },
  page: {
    VideoPage: ({
      page,
      watchable,
      notice,
    }: {
      page: PageParts;
      watchable: object | null;
      notice: { words: string } | string | null;
    }) => <Page {...page} words={typeof notice === 'string' ? undefined : notice?.words} plays={watchable !== null} />,
  },
  scrubber: {
    SCRUBBER_ABOVE: 34,
    PageScrubber: ({ elapsed, total, onGrab, onSeek, onRelease, onCutOff }: ComponentProps<typeof PageScrubber>) => (
      <div data-testid="scrubber">
        {`${elapsed} of ${total}`}
        <button aria-label="grab the line" onClick={onGrab} />
        <button onClick={() => onSeek(9)}>go to 9</button>
        <button aria-label="let go of the line" onClick={onRelease} />
        <button aria-label="lose the line" onClick={onCutOff} />
      </div>
    ),
  },
  button: {
    Button: ({ title, onPress }: { title: string; onPress: () => void }) => <button onClick={onPress}>{title}</button>,
  },
  compareText: {
    CompareText: ({ children, numberOfLines }: { children: ReactNode; numberOfLines?: number }) => (
      <span data-lines={numberOfLines}>{children}</span>
    ),
  },
};
