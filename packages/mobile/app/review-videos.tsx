import { useIsFocused, useRouter } from 'expo-router';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { SystemBars } from 'react-native-edge-to-edge';
import { holdUntilLaunchReady } from '../src/components/launch-update/hold-until-launch-ready';
import { clearIntent, reviewIntent } from '../src/components/attempts/open-review';
import { useArchive } from '../src/lib/attempts/use-archive';

const ReviewVideos = lazy(async () => ({
  default: (await import('../src/components/attempts/ReviewVideos')).ReviewVideos,
}));

function ReviewRoute() {
  const [intent] = useState(reviewIntent);
  const archive = useArchive();
  const focused = useIsFocused();
  const router = useRouter();
  const close = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/climbs');
    }
  }, [router]);
  const available = intent && archive === intent.archive && archive.current();
  useEffect(() => {
    clearIntent(intent);
    if (!available && focused) {
      close();
    }
  }, [available, close, focused, intent]);

  return available ? (
    <Suspense fallback={null}>
      <SystemBars style="light" />
      <ReviewVideos {...intent} focused={focused} onClose={close} />
    </Suspense>
  ) : null;
}

export default holdUntilLaunchReady(ReviewRoute);
