import { Redirect, useLocalSearchParams } from 'expo-router';
import { gymLinkPageHref } from '../../../src/components/gym-page/gym-link-route';

/**
 * `/gym/{slug}` — www's gym page URL, which a gym's poster and its share link
 * carry. iOS hands it to the app once the association file claims it, so this
 * opens the app's own gym page (`/gyms/[gym]`, slug or uuid) on the root stack.
 * The root anchor keeps a cold start's way back: the page's Back lands on the
 * climber's start tab.
 *
 * A printed code's `?src=qr&medium=…` rides along and the gym page counts it
 * once the gym loads (`src/lib/gym-qr-scan.ts`). Deeper paths (`/poster`,
 * `/manage`) are web pages: `[...rest].tsx` beside this sends them to the
 * browser. See `src/components/gym-page/gym-link-route.ts`.
 */
export default function GymLinkRoute() {
  const params = useLocalSearchParams();
  const href = gymLinkPageHref(params);
  return <Redirect href={href ?? '/(tabs)/home'} />;
}
