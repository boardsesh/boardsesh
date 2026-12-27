import type { ClimbVideo } from '../video-post/climb-video-requests';
import type { PostView } from '../video-post/post-views';
import { standInFor, type LinkOnClimb } from './fold-links';
import { isHidden } from './gone-videos';
import { isUnfinished, shownPost, shownRow, type ShownVideo, type VideoStage } from './shown-video';

/** One card in a row or a grid. */
export type VideoCardItem<Link> =
  | { kind: 'video'; key: string; video: ShownVideo }
  /** On Instagram or TikTok. It opens there. */
  | { kind: 'link'; key: string; link: Link };

type VideosToMerge<Link> = {
  /** This phone's queue, in the order it goes up. */
  posts: readonly PostView[];
  /** The server's list, in its own order. */
  rows: readonly ClimbVideo[];
  /** Deleted, reported or blocked on this phone (`goneVideos`). The server's list can be older than that. */
  gone: ReadonlySet<string>;
  links: readonly Link[];
  linkKey: (link: Link) => string;
  /** The link itself, to tell whether one of the videos stands in for it. */
  linkOf: (link: Link) => LinkOnClimb;
  /**
   * More of `rows` is still to come: the first answer, or another page. The links wait for it, because
   * cards that land in the middle would push away the one under someone's finger.
   */
  hasMoreRows?: boolean;
};

/**
 * Every video in one list. The climber's own unfinished ones first, newest first, then what the server
 * says in the order it says it, then the links that no video here stands in for (`standInFor`). A video in
 * both the queue and the server's list is one card, and it keeps its place while it goes from posting to
 * live: the queue remembers it for a while.
 */
export function mergeVideos<Link>({
  posts,
  rows,
  gone,
  links,
  linkKey,
  linkOf,
  hasMoreRows = false,
}: VideosToMerge<Link>): VideoCardItem<Link>[] {
  const rowById = new Map(rows.map((row) => [row.id, row]));
  const onThisPhone = posts.map((post) => shownPost(post, rowById.get(post.id))).reverse();
  const ids = new Set(posts.map(({ id }) => id));
  const onServer = [...rowById.values()].flatMap((row) => (ids.has(row.id) ? [] : shownRow(row)));
  const ownUnfinished = (video: ShownVideo) => video.isMine && isUnfinished(video);
  const hosted = [
    ...onThisPhone,
    ...onServer.filter(ownUnfinished),
    ...onServer.filter((video) => !ownUnfinished(video)),
  ];
  const shown = hosted.filter((video) => !isHidden(gone, video));
  const standIn = standInFor(shown);
  const seen = new Set<string>();
  const ownCards = (hasMoreRows ? [] : links).filter((link) => {
    const key = linkKey(link);
    // Repeats go last: a link that has no card on one climb still has one for the other climb it is on.
    if (standIn(linkOf(link)) !== undefined || seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
  return [
    ...shown.map((video) => ({ kind: 'video' as const, key: video.id, video })),
    ...ownCards.map((link) => ({ kind: 'link' as const, key: linkKey(link), link })),
  ];
}

/** Only the ones posted here, which are the ones our own player has. */
export const videosOf = <Link>(items: readonly VideoCardItem<Link>[]): ShownVideo[] =>
  items.flatMap((item) => (item.kind === 'video' ? item.video : []));

/** What the line is about when several of their own are on the climb: first what needs an answer, then what moves. */
const LINE_ORDER: readonly VideoStage['kind'][] = [
  'mobile-data-question',
  'preparing',
  'uploading',
  'almost-live',
  'paused',
  'waiting-for-signal',
  'waiting-for-wifi',
  'queued',
  'elsewhere',
  'failed',
  'taken-down',
];

/**
 * The climber's own video that the line above the cards is about. Null when there is nothing to say, and
 * the line counts the videos.
 */
export function videoInTheLine<Link>(items: readonly VideoCardItem<Link>[]): ShownVideo | null {
  const own = videosOf(items).filter((video) => video.isMine && isUnfinished(video));
  const rank = ({ stage }: ShownVideo) => LINE_ORDER.indexOf(stage.kind);
  return own.reduce<ShownVideo | null>((first, video) => (first && rank(first) <= rank(video) ? first : video), null);
}
