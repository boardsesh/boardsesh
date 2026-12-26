import { lazy, Suspense } from 'react';

// Only here: the first apps with this page's code have no video player, and would stop on loading it.
const VideoLinksScreen = lazy(() => import('../../src/components/settings/VideoLinksScreen'));

export default function DevVideoLinksRoute() {
  return (
    <Suspense fallback={null}>
      <VideoLinksScreen />
    </Suspense>
  );
}
