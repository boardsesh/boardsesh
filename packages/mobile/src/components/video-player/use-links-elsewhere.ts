import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { isInstagramUrl, isTikTokUrl, type BetaLink } from '@boardsesh/shared-schema';
import { useTell } from '../../hooks/use-tell';
import { standInFor } from '../../lib/climb-videos/fold-links';
import { isLinkHidden } from '../../lib/climb-videos/gone-videos';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { useGoneVideos } from '../../lib/climb-videos/use-gone-videos';
import { useBetaLinks } from '../../lib/graphql/hooks';
import { useReportLink } from '../link-reports/link-report-context';
import { openBetaLink } from '../play-drawer/open-beta-link';

/** Names of sites are the same in every language. */
const siteOf = (link: string): string | null => {
  if (isInstagramUrl(link)) {
    return 'Instagram';
  }
  return isTikTokUrl(link) ? 'TikTok' : null;
};

export type LinkElsewhere = {
  site: string;
  open: () => void;
  /** Null for somebody who can't, because they are signed out. */
  report: (() => void) | null;
};

type FoldedLink = Pick<BetaLink, 'link' | 'climb_uuid' | 'foreign_username'>;

/**
 * The links without a card because this video stands in for them, for its ⋯. They open over there. Once the
 * climb's own links are here they say which ones there still are: this video can be from before one was deleted.
 */
export function useLinksElsewhere(video: ShownVideo): readonly LinkElsewhere[] {
  const { t } = useTranslation(['session', 'video']);
  const tell = useTell();
  const gone = useGoneVideos();
  const { boardName, uuid, name } = video.climb;
  const report = useReportLink();
  const climbName = name ?? t('video:card.climb');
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
    const named = video.linksElsewhere.map((link) => ({ link, climb_uuid: uuid, foreign_username: null }));
    const folded: readonly FoldedLink[] = onClimb?.filter((link) => standIn(link) !== undefined) ?? named;
    return folded.flatMap((link) => {
      const site = siteOf(link.link);
      if (!site || isLinkHidden(gone, link)) {
        return [];
      }
      return {
        site,
        open: () => void open(link),
        report: report && (() => report({ link, boardName, climbName })),
      };
    });
  }, [video, uuid, boardName, climbName, onClimb, gone, open, report]);
}
