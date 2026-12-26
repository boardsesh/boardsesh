import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { holdUntilLaunchReady } from '../src/components/launch-update/hold-until-launch-ready';
import { forgetVisit, readVisit } from '../src/components/attempts/open-attempts';
import { useArchive } from '../src/lib/attempts/use-archive';
import { useAuthGeneration } from '../src/hooks/use-auth-generation';

// Loading expo-video before the native capability check crashes older OTA targets.
const MyAttempts = lazy(async () => ({ default: (await import('../src/components/attempts/MyAttempts')).MyAttempts }));

function MyAttemptsRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [visit] = useState(() => readVisit(id));
  const archive = useArchive();
  const generation = useAuthGeneration();
  const focused = useIsFocused();
  const router = useRouter();
  const close = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/climbs');
    }
  }, [router]);
  const available =
    visit && generation === visit.generation && archive && visit.owner === archive.owner && archive.current();
  useEffect(() => {
    forgetVisit(id);
    if (!available && focused) {
      close();
    }
  }, [available, close, focused, id]);
  return available ? (
    <Suspense fallback={null}>
      <MyAttempts archive={archive} project={visit.project} play={visit.play} onClose={close} />
    </Suspense>
  ) : null;
}

export default holdUntilLaunchReady(MyAttemptsRoute);
