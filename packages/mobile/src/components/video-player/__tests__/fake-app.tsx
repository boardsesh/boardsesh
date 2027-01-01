import { useContext, type ComponentProps, type ReactNode } from 'react';
import type { BetaLink } from '@boardsesh/shared-schema';
import { LinkReportContext, LinkReportOpenContext, type LinkToReport } from '../../link-reports/link-report-context';
import { isVideoGone } from '../../../lib/climb-videos/is-video-gone';
import type { VideoCardItem } from '../../../lib/climb-videos/merge-videos';
import type { ShownVideo } from '../../../lib/climb-videos/shown-video';
import type { VideoFile } from '../../../lib/climb-videos/video-file';
import type { ClimbVideo } from '../../../lib/video-post/climb-video-requests';
import { WatchLook, type Look } from '../../../lib/video-watches/watch-look';
import type { PostView } from '../../../lib/video-post/post-views';
import type { CompareTopBarProps } from '../../video-compare/CompareTopBar';
import type { CommentsPanel } from '../../video-comments/CommentsPanel';
import { VideoPostingContext, type VideoPosting } from '../../video-post/video-posting';
import type { PageParts } from '../FeedPage';
import type { PageScrubber } from '../PageScrubber';
import { PlayerVisitContext, type PlayerVisit } from '../player-visit';
import type { InstagramSource } from '../../video-editor/instagram-source';

type Question = { title: string; message?: string; confirmLabel: string };
type Get = { id: string; use: (file: VideoFile) => Promise<void> };

type TrustRequest =
  | 'setClimbVideoBoard'
  | 'setClimbVideoWallSize'
  | 'climbVideoBoards'
  | 'reportClimbVideo'
  | 'appealClimbVideo'
  | 'removeClimbVideoFromWall'
  | 'blockUser'
  | 'unblockUser';

const untouched = () => ({
  account: 1,
  focused: true,
  /** A server that puts videos on logs. Off, the pages are as they were before. */
  canChangeLog: false,
  /** The videos whose pages were drawn, once for each time. */
  drawn: [] as string[],
  /** This phone's queue, and the server's list for the climb. */
  posts: [] as PostView[],
  rows: [] as ClimbVideo[],
  askedForRows: [] as boolean[],
  /** Where a video plays from. */
  links: async (_id: string): Promise<unknown> => null,
  /** The one video the server gives for a link, and the ids it was asked about. */
  linked: async (_id: string): Promise<unknown> => null,
  linkedAsked: [] as string[],
  /** A build with the video player in it. */
  hasVideoPlayer: true,
  linksAsked: 0,
  /** The ids of every request for several at once. A server that doesn't know the question throws. */
  batches: [] as (readonly string[])[],
  batch: null as ((ids: readonly string[]) => Promise<{ id: string; playback: unknown }[]>) | null,
  /** How the server answers for a page of the feed, by where it goes on from. */
  feed: async (_after: string | null): Promise<unknown> => null,
  feedAsked: [] as unknown[],
  /** On mobile data. */
  isMetered: false,
  /** The analytics events that went out. */
  tracked: [] as { name: string; properties: unknown }[],
  /** The climb's own list, and how it stands. */
  /** The links the climb asked for before. Undefined from a profile. */
  knownLinks: undefined as BetaLink[] | undefined,
  /** What the sheet to report a link was opened for, and whether it is open. */
  reportedLinks: [] as LinkToReport[],
  isReportingLink: false,
  climbList: { items: [] as VideoCardItem<BetaLink>[], isKnown: true, isError: false, isRefetching: false },
  /** A climber's, a page at a time. */
  climberList: { rows: [] as ClimbVideo[], isKnown: true, hasMore: false, isLoadingMore: false, isError: false },
  /** Null for whoever can't post a video. */
  posting: null as VideoPosting | null,
  /** Whether a link opens over there. */
  linkOpens: true,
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
  /** One that is asked for is still on its way when the test looks. */
  isSlow: false,
  compare: null as (() => void) | null,
  replaced: [] as unknown[],
  dismissedTo: [] as unknown[],
  /** The video that went to the Instagram screen, and the files on this phone with their size. */
  instagram: null as InstagramSource | null,
  kept: new Map<string, number>(),
  /** Who can see the log of a video that they posted just now. */
  /** How often the phone said that something is done. */
  successes: 0,
  shared: [] as unknown[],
  dismissed: 'dismissed',
  still: null as string | null,
  /** "Only you" or "Followers", by the id of the climber's own video. */
  audiences: new Map<string, string>(),
  me: { username: 'Robin', avatarUrl: 'robin.jpg' },
  isOffline: false,
  reduceMotion: false,
  screenReader: false,
  /** Whether this phone knows the climb, and whether the video was opened from the climb's own drawer. */
  knowsClimb: true,
  isFromClimb: null as boolean | null,
  /** What the pages can ask the player that is open. */
  visit: null as PlayerVisit | null,
  isSignedIn: true,
  /** The likes that were sent, true for one and false to take it back, and how the server answers. */
  votes: [] as boolean[],
  votedOn: null as object | null,
  vote: async (wantVoted: boolean) => ({ userVote: wantVoted ? 1 : null, upvotes: wantVoted ? 1 : 0 }) as unknown,
  haptics: 0,
  /** The lists that were asked for again. */
  refreshed: [] as string[],
  /** What only has an OK. */
  told: [] as string[],
  /** The words under those, in the same order. */
  toldAbout: [] as (string | undefined)[],
  /** What was asked of the server about reports and blocks, and how each of them ends. */
  sent: [] as unknown[][],
  toldSentry: [] as unknown[],
  server: {} as Partial<Record<TrustRequest, () => Promise<unknown>>>,
  /** Whether this climber can post a video. */
  canPost: true,
  canWatch: true,
  /** Whether this climber can read and write comments at all. */
  commentsOpen: false,
  /** They reported the video, so it is out of their sight. */
  isReported: false,
  wall: null as { uuid: string; name: string; ownerId: string } | null,
  /** What the watch history got, and for which account. */
  watched: [] as { look: Look; account: number }[],
  /** How often it was told to send that without waiting. */
  flushes: 0,
  clock: Date.parse('2026-12-25T18:00:00.000Z'),
  /** The Allow under which how they watch may be kept. Null for none, undefined while nobody knows. */
  detailAllow: 'first' as string | null | undefined,
});

const consent = new Set<() => void>();
/** They turn analytics on or off, wherever they are, or this phone asks for their answer again. */
export const allowAnalytics = (allow: string | null | undefined) => {
  app.detailAllow = allow;
  consent.forEach((listener) => listener());
};

/** What the player's tests read back from the app around it, and what they set in it. */
export const app = untouched();
export const resetApp = () => void Object.assign(app, untouched());

const NOBODY: ReadonlySet<string> = new Set();
/** The same function for the same list, as in the app. */
const asksMore = new Map<string, () => void>();
const moreOf = (userId: string, limit?: number) => {
  const key = `${userId}, ${limit}`;
  const ask = asksMore.get(key) ?? (() => void app.done.push(`more of ${key}`));
  asksMore.set(key, ask);
  return ask;
};

const request =
  (name: TrustRequest) =>
  async (...asked: unknown[]) => {
    app.sent.push([name, ...asked]);
    return (await app.server[name]?.()) ?? true;
  };

const vote = ({ wantVoted, ...what }: { wantVoted: boolean }) => {
  app.votes.push(wantVoted);
  app.votedOn = what;
  return app.vote(wantVoted);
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
const reportLink = (link: LinkToReport) => void app.reportedLinks.push(link);

export const modules = {
  me: { usePartyProfile: () => app.me },
  authStore: {
    captureAuthCredentialGeneration: () => app.account,
    isAuthCredentialGenerationCurrent: (generation: number) => generation === app.account,
    subscribeAuthCredentialGenerationChanges: () => () => {},
  },
  requests: {
    climbVideo: (id: string) => {
      app.linkedAsked.push(id);
      return app.linked(id);
    },
    climbVideoPlayback: (id: string) => {
      app.linksAsked += 1;
      return app.links(id);
    },
    climbVideoPlaybacks: async (ids: readonly string[]) => {
      app.batches.push(ids);
      if (app.batch) {
        return app.batch(ids);
      }
      // One that may not be watched is left out. Whatever else goes wrong goes wrong for all of them.
      const answers = ids.map(async (id) => {
        try {
          return [{ id, playback: await app.links(id) }];
        } catch (error) {
          if (isVideoGone(error)) {
            return [];
          }
          throw error;
        }
      });
      return (await Promise.all(answers)).flat();
    },
    climbVideoFeed: (_board: object, after: string | null, first?: number) => {
      app.feedAsked.push(first === undefined ? after : { after, first });
      return app.feed(after);
    },
    climbVideoBoards: request('climbVideoBoards'),
    setClimbVideoBoard: request('setClimbVideoBoard'),
    setClimbVideoWallSize: request('setClimbVideoWallSize'),
    deleteClimbVideo: (id: string) => {
      app.deleted.push(id);
      return app.remove();
    },
  },
  posts: {
    useVideoPost: (id: string) => {
      app.drawn.push(id);
      return app.posts.find((post) => post.id === id) ?? null;
    },
    useVideoPosts: () => app.posts,
    videoPostActions: {
      discard: (id: string) => app.done.push(`discard ${id}`),
      waitForWifi: (id: string) => app.done.push(`wait for wifi with ${id}`),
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
  betaVideos: {
    useBetaVideos: (boardName: string, climb: string) => ({
      ...app.climbList,
      refetch: () => app.done.push(`the videos of ${boardName} ${climb} again`),
    }),
  },
  hostedOfClimber: {
    useHostedOfClimber: (userId: string, limit?: number) => ({
      ...app.climberList,
      posts: app.posts,
      gone: NOBODY,
      isRefetching: false,
      loadMore: moreOf(userId, limit),
      refetch: () => app.done.push(`the videos of ${userId} again`),
    }),
  },
  postHost: {
    VideoPostHost: ({ children }: { children: ReactNode }) => (
      <VideoPostingContext value={app.posting}>{children}</VideoPostingContext>
    ),
  },
  linkReports: {
    LinkReportHost: ({ children }: { children: ReactNode }) => (
      <LinkReportContext value={app.isSignedIn ? reportLink : null}>
        <LinkReportOpenContext value={app.isReportingLink}>{children}</LinkReportOpenContext>
      </LinkReportContext>
    ),
  },
  openLink: {
    openBetaLink: async ({ link }: BetaLink) => {
      app.done.push(`open ${link}`);
      return app.linkOpens;
    },
  },
  linkCard: {
    BETA_CARD_WIDTH: 108,
    detectPlatform: (link: string) => ({ name: link.includes('tiktok') ? 'tiktok' : 'instagram' }),
    BetaVideoCardView: ({ link, onPress }: { link: BetaLink; onPress: () => void }) => (
      <button onClick={onPress}>{`@${link.foreign_username}`}</button>
    ),
  },
  getVideo: {
    useGetVideo: () => ({
      isGetting: app.isGetting,
      cancel: () => app.done.push('stop the download'),
      get: async (id: string, use: Get['use']) => {
        app.isGetting ||= app.isSlow;
        app.gets.push({ id, use });
      },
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
  hooks: {
    useVote: () => ({ mutateAsync: vote }),
    useBetaLinks: () => ({ data: app.knownLinks }),
    useBoard: (uuid: string | null) => ({ data: uuid !== null && app.wall ? { name: app.wall.name } : undefined }),
  },
  auth: { useAuth: () => ({ isAuthenticated: app.isSignedIn, isLoading: false }) },
  connectivity: { getConnectivitySnapshot: () => ({ effectiveOffline: app.isOffline }) },
  haptics: {
    hapticSelection: () => {},
    hapticError: () => {},
    hapticSuccess: () => void (app.successes += 1),
    hapticLight: () => void (app.haptics += 1),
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
  /** And Change log. */
  changeLog: {
    useChangeLog: (
      { id, logUuid, isMine, stage }: ShownVideo,
      _generation: number,
      { canChange, isActive }: { canChange: boolean; isActive: boolean },
    ) => ({
      logUuid,
      whoWatches: canChange && isActive ? (app.audiences.get(id) ?? null) : null,
      open: isMine && stage.kind === 'live' && app.canChangeLog ? () => app.done.push('change the log') : null,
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
      isHidden: app.isReported,
      isCovered: false,
      sheets: null,
    }),
  },
  /** The comments on a video, with a row of buttons for what they do to the player. They have a test of their own. */
  comments: {
    CommentsPanel: ({ at, video, on, countBy, onOpenProfile, onClosed }: ComponentProps<typeof CommentsPanel>) => (
      <section aria-label={`Comments on ${on.entityId}${video.isMine ? ', theirs' : ''}`} data-at={at?.commentUuid}>
        <button onClick={() => countBy(1)}>one more comment</button>
        <button onClick={() => countBy(1)(false)}>one that fails</button>
        <button onClick={() => onOpenProfile('user-3')}>face in the comments</button>
        <button onClick={onClosed}>close the comments</button>
      </section>
    ),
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
    useChromeIconButtonSize: () => 44,
    ChromeIconButton: ({ accessibilityLabel, onPress }: { accessibilityLabel: string; onPress: () => void }) => (
      <button onClick={onPress}>{accessibilityLabel}</button>
    ),
  },
  /** The climb of the video. Opening it has a test of its own. */
  climb: {
    RailClimb: {
      RailClimb: ({ onPress }: { onPress: () => void }) => <i data-testid="climb picture" onClick={onPress} />,
    },
    lookup: {
      useVideoClimb: (_climb: object, _from: object, isWanted: boolean) =>
        isWanted && app.knowsClimb ? { climb: { difficulty: '6a/V3' } } : null,
    },
    open: {
      useOpenClimb: ({ known, isFromClimb }: { known: object | null; isFromClimb: boolean }) => {
        app.isFromClimb = isFromClimb;
        app.visit = useContext(PlayerVisitContext);
        return known ? () => app.done.push('open the climb') : null;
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
    PageScrubber: ({
      elapsed,
      total,
      disabled,
      look,
      hasTimes,
      onGrab,
      onSeek,
      onRelease,
      onCutOff,
    }: ComponentProps<typeof PageScrubber>) => (
      <div data-testid="scrubber" data-disabled={disabled} data-look={look} data-times={hasTimes}>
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
  metered: {
    useIsMetered: () => app.isMetered,
    isMetered: ({ type }: { type: string }) => type === 'cellular',
  },
  analytics: { track: (name: string, properties: unknown) => void app.tracked.push({ name, properties }) },
  consent: { isAttributionAuthorityGranted: () => typeof app.detailAllow === 'string' },
  watches: {
    videoWatches: { flush: () => void (app.flushes += 1) },
    createWatchLook: () =>
      new WatchLook({
        now: () => app.clock,
        detailAllow: () => app.detailAllow,
        onConsent: (listener) => {
          consent.add(listener);
          return () => consent.delete(listener);
        },
        keep: (look, account) => app.watched.push({ look, account }),
      }),
  },
  textAction: {
    TextAction: ({ label, onPress }: { label: string; onPress: () => void }) => (
      <button onClick={onPress}>{label}</button>
    ),
  },
  compareText: {
    CompareText: ({ children, numberOfLines }: { children: ReactNode; numberOfLines?: number }) => (
      <span data-lines={numberOfLines}>{children}</span>
    ),
  },
};
