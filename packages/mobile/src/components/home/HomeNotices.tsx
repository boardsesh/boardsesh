import type { BoardArtReadiness } from '../../lib/board-render/ready-board-art';
import { pickHomeNotice, type HomeNoticeDecision } from '../../lib/home-notices';
import type { HomeLogbookCardState } from '../../lib/logbook-import/logbook-import-state';
import { AppStorePrompt } from '../AppStorePrompt';
import { HomeRunningNow } from '../task-progress/HomeRunningNow';
import { HomeLogbookImportCard, useHomeLogbookImportNotice } from '../logbook-arrival/HomeLogbookImportCard';
import { HomeSupportCard, useHomeSupportNotice, type HomeSupportNotice } from './HomeSupportCard';
import { HomeYearRecapCard } from './HomeYearRecapCard';
import { useHomeArrival } from '../gym-arrival/use-home-arrival';
import { useHomeYearRecapNotice, type HomeYearRecapNotice } from './use-home-year-recap-notice';

/**
 * The card at the top of Home, above the sections: one at a time (`lib/home-notices.ts`). The
 * logbook import while it copies or has just landed, else the year recap in December and January,
 * else the monthly support card, else the store review ask. Each decides from its own inputs and
 * only the winner mounts. Self-contained, so mounting it in Home's memoised header adds nothing to
 * that header's dependencies.
 */
export function HomeNotices() {
  const logbookImport = useHomeLogbookImportNotice();
  const yearRecap = useHomeYearRecapNotice();
  const support = useHomeSupportNotice();
  const arrival = useHomeArrival();
  return (
    <>
      {/* Above the one-at-a-time notices: work in progress never waits its turn. */}
      <HomeRunningNow />
      {/* The gym arrival card stands above these (HomeArrivalCard). One ask at a time, so they wait under it. */}
      {arrival === null ? (
        <HomeNoticesView logbookImport={logbookImport} yearRecap={yearRecap} support={support} />
      ) : null}
    </>
  );
}

export type HomeNoticesViewProps = {
  logbookImport: HomeNoticeDecision<HomeLogbookCardState>;
  yearRecap: HomeNoticeDecision<HomeYearRecapNotice>;
  support: HomeNoticeDecision<HomeSupportNotice>;
  /** For captures: the import card's board thumbnail has drawn (or failed). */
  onArtReadinessChange?: (readiness: BoardArtReadiness) => void;
};

/** Draws the one notice that wins; nothing while a higher one is still deciding. */
export function HomeNoticesView({ logbookImport, yearRecap, support, onArtReadinessChange }: HomeNoticesViewProps) {
  const winner = pickHomeNotice({
    logbookImport: logbookImport.status,
    yearRecap: yearRecap.status,
    support: support.status,
  });
  if (winner === 'logbookImport' && logbookImport.status === 'show') {
    return <HomeLogbookImportCard state={logbookImport.notice} onArtReadinessChange={onArtReadinessChange} />;
  }
  if (winner === 'yearRecap' && yearRecap.status === 'show') {
    return <HomeYearRecapCard {...yearRecap.notice} />;
  }
  if (winner === 'support' && support.status === 'show') {
    return <HomeSupportCard {...support.notice} />;
  }
  // Last, so nothing waits on it: the browser app's prompt decides inside its own component.
  return winner === 'storePrompt' ? <AppStorePrompt surface="home" /> : null;
}
