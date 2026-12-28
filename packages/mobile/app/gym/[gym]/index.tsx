import { Redirect, useLocalSearchParams } from 'expo-router';
import { gymLinkTarget } from '../../../src/components/gym-page/gym-link-route';
import { GymWebPageHandoff } from '../../../src/components/gym-page/GymWebPageHandoff';

/**
 * `/gym/{slug}` — www's gym page URL, which a gym's poster, its share link and
 * Safari's "Open" banner on its page carry. This opens the app's own gym page
 * (`/gyms/[gym]`, slug or uuid) on the root stack. The root anchor keeps a cold
 * start's way back: the page's Back lands on the climber's start tab.
 *
 * A printed code's `?src=qr&medium=…` rides along and the gym page counts it
 * once the gym loads (`src/lib/gym-qr-scan.ts`). A slug spelled like a static
 * screen under `app/gyms/` opens the www page instead. Deeper paths (`/poster`,
 * `/manage`) are web pages: `[...rest].tsx` beside this sends them to the
 * browser. See `src/components/gym-page/gym-link-route.ts`.
 */
export default function GymLinkRoute() {
  const params = useLocalSearchParams();
  const target = gymLinkTarget(params);
  if (target.kind === 'web') {
    return <GymWebPageHandoff url={target.url} opener="in-app-browser" />;
  }
  return <Redirect href={target.kind === 'page' ? target.href : '/(tabs)/home'} />;
}
