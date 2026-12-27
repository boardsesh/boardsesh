import { PostHogMaskView } from 'posthog-react-native';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Redirect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { StyleSheet } from 'react-native';
import { hapticLight } from '../../../lib/haptics';
import { MoreForm } from '../../MoreForm';
import { openAttempts } from '../../attempts/open-attempts';
import { openSorting } from '../../your-videos/open-sorting';
import { usePersonalTrouble } from './personal-status';
import { buildVideoStorage, climbsWithSize, type StoredClimb, type VideoStorageState } from './storage-sections';
import { usePersonalStorage } from './use-personal-storage';
import { totalOf, useVideoStorage } from './use-video-storage';
import { useVideosPage } from './use-videos-page';

const PAGE = 20;

/** Settings › Videos › Storage. A link reaches it directly, also without anything to show here. */
export function VideoStorageScreen() {
  const page = useVideosPage();
  if (page === null || page?.stores === false) {
    return <Redirect href="/settings/videos" />;
  }
  return page ? <VideoStorage compares={page.compares} /> : null;
}

/** No analytics on this page. The names of climbs and what they take up belong only on this phone. */
function VideoStorage({ compares }: { compares: boolean }) {
  const { t } = useTranslation('common');
  const { archive, library, hasFailed, retry, compared, bytes } = useVideoStorage(compares);
  const [listed, setListed] = useState(PAGE);
  const onShowMore = useCallback(() => setListed((already) => already + PAGE), []);
  const personal = usePersonalStorage(archive, library ? totalOf(library, 'reclaimable') : 0);
  const trouble = usePersonalTrouble(archive);
  /** Settled when the page opens. A retry goes from trouble to busy and back, and may not move the button they tapped. */
  const [opened, setOpened] = useState({ archive, isPersonalFirst: trouble !== null });
  if (opened.archive !== archive) {
    setOpened({ archive, isPersonalFirst: trouble !== null });
  }
  const { isPersonalFirst } = opened;
  const climbs = useMemo(() => climbsWithSize(library?.projects ?? []), [library]);

  const isOpening = useRef(false);
  const onOpen = useCallback(
    async ({ boardName, climbUuid }: StoredClimb) => {
      if (!archive || isOpening.current) {
        return;
      }
      isOpening.current = true;
      hapticLight();
      try {
        const [latest] = await archive.list({ boardName, climbUuid, limit: 1 });
        if (latest && archive.current()) {
          openAttempts({ ...latest, sessionId: null, tickUuid: null }, archive.owner);
        }
      } catch {
        // The library is locked or on its way out. The row is still there to tap again.
      } finally {
        isOpening.current = false;
      }
    },
    [archive],
  );

  const isSyncing = !!archive?.sync?.enabled;
  const stored = useMemo((): VideoStorageState['library'] => {
    if (!archive) {
      return null;
    }
    if (!library) {
      return hasFailed ? { kind: 'failed', onRetry: retry } : { kind: 'reading' };
    }
    const cloudBytes = totalOf(library, 'cloudBytes');
    return {
      kind: 'known',
      climbs,
      listed,
      onShowMore,
      onOpen: (climb) => void onOpen(climb),
      cloudBytes: isSyncing || cloudBytes > 0 ? cloudBytes : null,
      toSort: { ...library.toSort, onOpen: () => openSorting(archive) },
    };
  }, [archive, library, hasFailed, retry, climbs, listed, onShowMore, onOpen, isSyncing]);

  const model = useMemo(
    () =>
      buildVideoStorage(t, {
        bytes,
        isICloud: process.env.EXPO_OS === 'ios',
        library: stored,
        personal,
        isPersonalFirst,
        compared,
      }),
    [t, bytes, stored, personal, isPersonalFirst, compared],
  );
  return (
    <PostHogMaskView style={styles.fill}>
      <MoreForm model={model} />
    </PostHogMaskView>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
