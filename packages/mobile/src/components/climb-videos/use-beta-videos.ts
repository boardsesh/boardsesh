import { useCallback, useMemo } from 'react';
import { betaLinkIdentity, type BetaLink } from '@boardsesh/shared-schema';
import { isLinkHidden } from '../../lib/climb-videos/gone-videos';
import { mergeVideos, videoInTheLine, type VideoCardItem } from '../../lib/climb-videos/merge-videos';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { useGoneVideos } from '../../lib/climb-videos/use-gone-videos';
import { useBetaLinks } from '../../lib/graphql/hooks';
import { useVideoPosts } from '../../lib/video-post/use-video-posts';
import { useHostedOnClimb } from './use-hosted-on-climb';

const NO_LINKS: readonly BetaLink[] = [];

const linkKey = ({ link }: BetaLink) => betaLinkIdentity(link);
const linkOf = (link: BetaLink) => link;

export type BetaVideos = {
  items: readonly VideoCardItem<BetaLink>[];
  /** The climber's own video that the line above the cards is about. */
  inTheLine: ShownVideo | null;
  /** Nothing to show yet, and something may come. */
  isLoading: boolean;
  /** Both lists are in, so there is a count to say. One on its own counts too few. */
  isKnown: boolean;
  isError: boolean;
  isRefetching: boolean;
  refetch: () => void;
};

/**
 * All of a climb's videos: the ones on Instagram and TikTok, and for whoever can watch those, the ones
 * posted here with the climber's own on top. `enabled: false` hands back what is known without asking.
 */
export function useBetaVideos(boardName: string, climbUuid: string, enabled = true): BetaVideos {
  const linked = useBetaLinks(boardName, climbUuid, enabled);
  const hosted = useHostedOnClimb(boardName, climbUuid, enabled);
  const { rows, canWatch, isWaiting } = hosted;
  const posts = useVideoPosts({ boardName, climbUuid });
  const gone = useGoneVideos();
  const known = (linked.isError ? undefined : linked.data) ?? NO_LINKS;
  const links = useMemo(() => known.filter((link) => !isLinkHidden(gone, link)), [known, gone]);
  const items = useMemo(
    () => mergeVideos({ posts, rows, gone, links, linkKey, linkOf, hasMoreRows: isWaiting }),
    [posts, rows, gone, links, isWaiting],
  );
  const inTheLine = useMemo(() => videoInTheLine(items), [items]);

  const isError = linked.isError || hosted.isError;
  const { refetch: refetchLinks } = linked;
  const { refetch: refetchHosted } = hosted;
  const refetch = useCallback(() => {
    void refetchLinks();
    if (canWatch) {
      void refetchHosted();
    }
  }, [refetchLinks, refetchHosted, canWatch]);
  return {
    items,
    inTheLine,
    isLoading: linked.isLoading || (enabled && isWaiting),
    isKnown: hosted.isKnown && linked.data !== undefined && !isError,
    isError,
    isRefetching: linked.isRefetching || hosted.isRefetching,
    refetch,
  };
}
