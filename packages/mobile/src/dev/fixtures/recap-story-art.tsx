// Board art readiness for the recap stories, month and year: a capture waits until every climb
// the page draws has painted its own board.
import { useCallback, useMemo, useRef, type ComponentProps } from 'react';
import type { ClimbListThumbnail } from '../../components/ClimbListThumbnail';
import type { TopSendCardItem, TopSendThumbnail } from '../../components/profile/TopSendsShelf';
import type { StoryRecapPage } from '../../components/profile/recap/year-recap-page-text';
import { StoryClimbThumbnail } from '../stories/StoryClimbRow';

/** How many board renders the page draws: the top climb, the year's top climbs, the benchmarks' climbs. */
export function recapStoryArtCount(page: StoryRecapPage | undefined, art: readonly TopSendCardItem[]): number {
  switch (page?.kind) {
    case 'topClimb':
      return Math.min(art.length, 1);
    case 'yearTopClimbs':
      return Math.min(art.length, page.climbs.length);
    case 'benchmarks':
      return page.examples.filter((example) => example.art !== null).length;
    default:
      return 0;
  }
}

/** The stories' thumbnail, reporting ready once `artCount` different climbs have painted. */
export function useRecapStoryThumbnail(
  artCount: number,
  onReady: () => void,
  onError: (error: unknown) => void,
): TopSendThumbnail {
  const painted = useRef(new Set<string>());
  return useMemo(
    () =>
      function ReadyThumbnail(props: ComponentProps<typeof ClimbListThumbnail>) {
        const { climbUuid } = props;
        const handleDisplayed = useCallback(() => {
          painted.current.add(climbUuid ?? '');
          if (painted.current.size >= artCount) {
            onReady();
          }
        }, [climbUuid]);
        return <StoryClimbThumbnail {...props} onArtDisplayed={handleDisplayed} onArtError={onError} />;
      },
    [artCount, onReady, onError],
  );
}
