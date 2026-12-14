import { AppStorePrompt } from '../AppStorePrompt';
import { HomeLogbookImportCard } from '../logbook-arrival/HomeLogbookImportCard';
import { HomeSupportCard } from './HomeSupportCard';

/**
 * The cards at the top of Home, above the sections: the logbook import while
 * it copies or has just landed, the monthly support card, the store review ask.
 * Each one decides for itself whether to draw, from its own inputs.
 */
export function HomeNotices() {
  return (
    <>
      <HomeLogbookImportCard />
      <HomeSupportCard />
      <AppStorePrompt surface="home" />
    </>
  );
}
