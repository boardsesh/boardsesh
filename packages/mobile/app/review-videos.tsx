import { useIsFocused, useRouter } from 'expo-router';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SystemBars } from 'react-native-edge-to-edge';
import { holdUntilLaunchReady } from '../src/components/launch-update/hold-until-launch-ready';
import { clearIntent, reviewIntent } from '../src/components/attempts/open-review';
import { ReviewWash } from '../src/components/attempts/ReviewWash';
import { VideoCoverFrame } from '../src/components/VideoCoverFrame';
import { useArchive } from '../src/lib/attempts/use-archive';

const ReviewVideos = lazy(async () => ({
  default: (await import('../src/components/attempts/ReviewVideos')).ReviewVideos,
}));

function ReviewRoute() {
  const { t } = useTranslation('video');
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

  // Also on its way out, so the cover never slides away black.
  // An import has a title of its own, and its intro is plain.
  const isImport = intent?.mode === 'add';
  const frame = (
    <VideoCoverFrame
      title={isImport ? t('attempts.import') : t('bulk.title')}
      backdrop={isImport ? null : <ReviewWash />}
      onClose={close}
    />
  );
  return (
    <>
      <SystemBars style="light" />
      {available ? (
        <Suspense fallback={frame}>
          <ReviewVideos {...intent} focused={focused} onClose={close} />
        </Suspense>
      ) : (
        frame
      )}
    </>
  );
}

export default holdUntilLaunchReady(ReviewRoute);
