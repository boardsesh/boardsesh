import type { BetaLink } from '@boardsesh/shared-schema';
import { linkId } from './gone-videos';
import type { ShownVideo } from './shown-video';

export type LinkOnClimb = Pick<BetaLink, 'climb_uuid' | 'link' | 'tick_uuid'>;

/**
 * Which of these videos stands in for a link: the same climber's, of the same climb. One card for one send,
 * and the video posted here is it. Undefined for a link that keeps its own card.
 *
 * The server knows who added a link and says so on the video (`linksElsewhere`). Two on the same log are one
 * send too, which this phone can tell by itself. Only a live video counts, so a link has its card back as soon
 * as the video is taken down, deleted here or hidden from this climber.
 */
export function standInFor(videos: readonly ShownVideo[]): (link: LinkOnClimb) => ShownVideo | undefined {
  const byPost = new Map<string, ShownVideo>();
  const byLog = new Map<string, ShownVideo>();
  for (const video of videos) {
    if (video.stage.kind !== 'live') {
      continue;
    }
    for (const link of video.linksElsewhere) {
      byPost.set(linkId({ climb_uuid: video.climb.uuid, link }), video);
    }
    if (video.logUuid) {
      byLog.set(video.logUuid, video);
    }
  }
  return (link) => byPost.get(linkId(link)) ?? (link.tick_uuid ? byLog.get(link.tick_uuid) : undefined);
}
