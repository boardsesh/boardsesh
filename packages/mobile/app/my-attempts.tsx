import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { holdUntilLaunchReady } from '../src/components/launch-update/hold-until-launch-ready';
import { forgetVisit, readVisit } from '../src/components/attempts/open-attempts';
import { YourVideosFrame } from '../src/components/your-videos/YourVideosFrame';
import { useArchive } from '../src/lib/attempts/use-archive';
import { useAuthGeneration } from '../src/hooks/use-auth-generation';
import { useAuth } from '../src/providers/auth-provider';

// Loading expo-video before the native capability check crashes older OTA targets.
const YourVideos = lazy(async () => ({
  default: (await import('../src/components/your-videos/YourVideos')).YourVideos,
}));

/** Your videos. The app says which climb or session with a key that works once. A link from outside opens all of them. */
function MyAttemptsRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [visit] = useState(() => readVisit(id));
  const archive = useArchive();
  const generation = useAuthGeneration();
  const { isAuthenticated, isLoading } = useAuth();
  const isLink = id === undefined;
  // Whose videos a link opened. It closes when somebody else signs in.
  const [linkOwner, setLinkOwner] = useState<string>();
  if (isLink && archive && linkOwner === undefined) {
    setLinkOwner(archive.owner);
  }
  const focused = useIsFocused();
  const router = useRouter();
  const close = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/climbs');
    }
  }, [router]);
  const owner = isLink ? linkOwner : visit?.generation === generation && visit.owner;
  const open = archive && archive.owner === owner && archive.current() ? archive : null;
  // On a cold start a link is here before the account and its library are.
  const isOpening = isLink && !archive && !linkOwner && (isLoading || isAuthenticated) && Platform.OS !== 'web';
  useEffect(() => {
    forgetVisit(id);
    if (!open && !isOpening && focused) {
      close();
    }
  }, [open, isOpening, close, focused, id]);
  const frame = <YourVideosFrame onClose={close} />;
  if (!open) {
    return isOpening ? frame : null;
  }
  return (
    <Suspense fallback={frame}>
      <YourVideos archive={open} project={visit?.project ?? null} session={visit?.session ?? null} onClose={close} />
    </Suspense>
  );
}

export default holdUntilLaunchReady(MyAttemptsRoute);
