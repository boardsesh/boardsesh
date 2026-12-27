import { standInFor } from '../../lib/climb-videos/fold-links';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import type { RecentBetaVideo } from '../../lib/graphql/hooks';
import type { HomeBetaItem } from './HomeBetaShelf';

/**
 * Fresh beta's cards, one for each send. A link that is folded into a video posted here has no card. When the
 * links were on screen first, the video takes the place of its link, so nothing moves.
 */
export function homeBetaItems(
  posted: readonly ShownVideo[],
  links: readonly RecentBetaVideo[],
  linksFirst: boolean,
): HomeBetaItem[] {
  const standIn = standInFor(posted);
  const placed = new Set<ShownVideo>();
  const linkCards = links.flatMap<HomeBetaItem>((video) => {
    const instead = standIn(video.betaLink);
    if (!instead) {
      return { kind: 'link', video };
    }
    if (!linksFirst || placed.has(instead)) {
      return [];
    }
    placed.add(instead);
    return { kind: 'video', video: instead };
  });
  const videoCards = posted.flatMap<HomeBetaItem>((video) => (placed.has(video) ? [] : { kind: 'video', video }));
  return linksFirst ? [...linkCards, ...videoCards] : [...videoCards, ...linkCards];
}
