// Board art readiness for the recap stories, month and year: a capture waits until every climb
// the page draws has painted its own board.
import { useCallback, useEffect, useMemo, useRef, type ComponentProps } from 'react';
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

/**
 * The stories' thumbnail, reporting ready once every climb still on the page has painted. A page
 * that drops a row for room (the largest text sizes) is ready without the row it dropped.
 */
export function useRecapStoryThumbnail(onReady: () => void, onError: (error: unknown) => void): TopSendThumbnail {
  const mounted = useRef(new Set<string>());
  const painted = useRef(new Set<string>());
  return useMemo(() => {
    const reportIfPainted = () => {
      const onPage = [...mounted.current];
      if (onPage.length > 0 && onPage.every((climbUuid) => painted.current.has(climbUuid))) {
        onReady();
      }
    };
    return function ReadyThumbnail(props: ComponentProps<typeof ClimbListThumbnail>) {
      const climbUuid = props.climbUuid ?? '';
      useEffect(() => {
        mounted.current.add(climbUuid);
        return () => {
          mounted.current.delete(climbUuid);
          reportIfPainted();
        };
      }, [climbUuid]);
      const handleDisplayed = useCallback(() => {
        painted.current.add(climbUuid);
        reportIfPainted();
      }, [climbUuid]);
      return <StoryClimbThumbnail {...props} onArtDisplayed={handleDisplayed} onArtError={onError} />;
    };
  }, [onReady, onError]);
}
