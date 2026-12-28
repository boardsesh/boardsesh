import { useMemo } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { gymSubpageWebUrl } from '../../../src/components/gym-page/gym-link-route';
import { GymWebPageHandoff } from '../../../src/components/gym-page/GymWebPageHandoff';

/**
 * `/gym/{slug}/…` — www's gym print sheet (`/poster`) and staff console
 * (`/manage`), which are web pages by design and never the app's gym page.
 *
 * The association file keeps them in the browser, but Safari's "Open" banner
 * on those pages hands the URL to the app anyway. This sends the same page
 * back to the system browser, where staff are signed in, and puts Home
 * underneath it.
 */
export default function GymSubpageLinkRoute() {
  const params = useLocalSearchParams();
  const pageUrl = useMemo(() => gymSubpageWebUrl(params), [params]);
  return <GymWebPageHandoff url={pageUrl} opener="system-browser" />;
}
