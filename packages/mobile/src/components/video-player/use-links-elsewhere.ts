import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { betaLinkIdentity, isInstagramUrl, isTikTokUrl, type BetaLink } from '@boardsesh/shared-schema';
import { useTell } from '../../hooks/use-tell';
import { standInFor } from '../../lib/climb-videos/fold-links';
import { isLinkHidden } from '../../lib/climb-videos/gone-videos';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { useGoneVideos } from '../../lib/climb-videos/use-gone-videos';
import { useBetaLinks } from '../../lib/graphql/hooks';
import { openBetaLink } from '../play-drawer/open-beta-link';

/** Names of sites are the same in every language. */
const siteOf = (link: string): string | null => {
  if (isInstagramUrl(link)) {
    return 'Instagram';
  }
  return isTikTokUrl(link) ? 'TikTok' : null;
};

export type LinkElsewhere = { site: string; open: () => void };

/** The links without a card because this video stands in for them, for its ⋯. They open over there. */
export function useLinksElsewhere(video: ShownVideo): readonly LinkElsewhere[] {
  const { t } = useTranslation('session');
  const tell = useTell();
  const gone = useGoneVideos();
  const { boardName, uuid } = video.climb;
  // Only what the climb already asked for: a link on the same log can be one the server didn't name.
  const { data: onClimb } = useBetaLinks(boardName, uuid, false);
  const open = useCallback(
    async (link: Pick<BetaLink, 'link' | 'climb_uuid'>) => {
      if (!(await openBetaLink(link))) {
        await tell(t('mobile.betaVideos.openError'));
      }
    },
    [tell, t],
  );
  return useMemo(() => {
    if (video.stage.kind !== 'live') {
      return [];
    }
    const standIn = standInFor([video]);
    const named = video.linksElsewhere.map((link) => ({ link, climb_uuid: uuid }));
    const folded = new Map(
      [...named, ...(onClimb ?? []).filter((link) => standIn(link) !== undefined)].map((link) => [
        betaLinkIdentity(link.link),
        link,
      ]),
    );
    return [...folded.values()].flatMap((link) => {
      const site = siteOf(link.link);
      return site && !isLinkHidden(gone, link) ? { site, open: () => void open(link) } : [];
    });
  }, [video, uuid, onClimb, gone, open]);
}
