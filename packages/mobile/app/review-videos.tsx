import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SystemBars } from 'react-native-edge-to-edge';
import { holdUntilLaunchReady } from '../src/components/launch-update/hold-until-launch-ready';
import { clearIntent, importSteps, reviewIntent } from '../src/components/attempts/open-review';
import { VideoCoverFrame } from '../src/components/VideoCoverFrame';
import { useArchive } from '../src/lib/attempts/use-archive';

const ImportWizard = lazy(async () => ({
  default: (await import('../src/components/import-wizard/ImportWizard')).ImportWizard,
}));

/** The step that a message asked for while this screen was open already. Taken once, so the same one can be asked again. */
function useAskedStep() {
  const { step } = useLocalSearchParams<{ step?: string }>();
  const router = useRouter();
  const asked = importSteps.find((one) => one === step);
  useEffect(() => {
    if (asked) {
      router.setParams({ step: undefined });
    }
  }, [asked, router]);
  return asked;
}

function ReviewRoute() {
  const { t } = useTranslation('video');
  const [intent] = useState(reviewIntent);
  const archive = useArchive();
  const focused = useIsFocused();
  const asked = useAskedStep();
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
  const frame = <VideoCoverFrame title={t('attempts.import')} onClose={close} />;
  return (
    <>
      <SystemBars style="light" />
      {available ? (
        <Suspense fallback={frame}>
          <ImportWizard {...intent} asked={asked} focused={focused} onClose={close} />
        </Suspense>
      ) : (
        frame
      )}
    </>
  );
}

export default holdUntilLaunchReady(ReviewRoute);
