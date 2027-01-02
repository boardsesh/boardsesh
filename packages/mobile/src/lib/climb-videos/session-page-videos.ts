import type { SessionDetail, SessionDetailTick } from '@boardsesh/shared-schema';
import { betaLinkIdentity, isBetaVideoUrl, mapBetaLink, type BetaLink } from '../beta-video-url';
import type { ClimbVideo } from '../video-post/climb-video-requests';
import { isLinkHidden } from './gone-videos';
import { mergeVideos } from './merge-videos';
import type { ShownVideo } from './shown-video';

const NO_ROWS: readonly ClimbVideo[] = [];

/** The videos that the server has on a session. The query asks for every field, which `ClimbVideo` stands for. */
export const rowsOfSessionPage = (session: Pick<SessionDetail, 'videos'> | null | undefined): readonly ClimbVideo[] =>
  (session?.videos as readonly ClimbVideo[] | undefined) ?? NO_ROWS;

export type SessionVideoItem = {
  kind: 'video';
  key: string;
  video: ShownVideo;
  /** The cover in full size. Null when there is none, and then the small one is all there is. */
  largePosterUrl: string | null;
  /** The log it is on. */
  tick: SessionDetailTick | null;
};
/** On Instagram or TikTok. It opens there. */
export type SessionLinkItem = { kind: 'link'; key: string; link: BetaLink; tick: SessionDetailTick };
export type SessionBetaItem = SessionVideoItem | SessionLinkItem;

type LinkOfTick = Pick<SessionLinkItem, 'link' | 'tick'>;

const linkKey = ({ link }: LinkOfTick) => betaLinkIdentity(link.link);
/** The server only gives the links of the log itself, whether the link says so or not. */
const linkOf = ({ link, tick }: LinkOfTick) => ({ ...link, tick_uuid: tick.uuid });

/**
 * Every video of a session: the climber's own unfinished ones, the others as the server lists them, then what its climbers have on Instagram
 * or TikTok. A link that one of the videos stands in for has no card, and neither has one that was reported here.
 */
export function betaOfSession(
  rows: readonly ClimbVideo[],
  ticks: readonly SessionDetailTick[],
  gone: ReadonlySet<string>,
): SessionBetaItem[] {
  const links = ticks.flatMap((tick) =>
    (tick.betaLinks ?? [])
      .map((row) => ({ link: mapBetaLink(row), tick }))
      // Before the check for one shown already: reported on one climb, it can still be fine on the next.
      .filter(({ link }) => isBetaVideoUrl(link.link) && !isLinkHidden(gone, link)),
  );
  const tickById = new Map(ticks.map((tick) => [tick.uuid, tick]));
  const largeById = new Map(rows.map(({ id, largePosterUrl }) => [id, largePosterUrl ?? null]));
  return mergeVideos({ posts: [], rows, gone, links, linkKey, linkOf }).map((item): SessionBetaItem => {
    if (item.kind === 'link') {
      return { kind: 'link', key: item.key, ...item.link };
    }
    const { key, video } = item;
    const tick = (video.logUuid ? tickById.get(video.logUuid) : undefined) ?? null;
    return { kind: 'video', key, video, largePosterUrl: largeById.get(video.id) ?? null, tick };
  });
}
