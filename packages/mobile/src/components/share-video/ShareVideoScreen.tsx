import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { useFocusEffect, useIsFocused } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useConnectivity } from '../../lib/connectivity/use-connectivity';
import type { LookedAt } from '../../lib/share-video/look-at-video';
import { dropSharedVideo } from '../../lib/share-video/receive-video';
import { getSharedVideo, type SharedVideo } from '../../lib/share-video/shared-video-store';
import { useSharedVideo } from '../../lib/share-video/use-shared-video';
import { videoAccessKey } from '../../lib/video-post/video-access-key';
import { useAuth } from '../../providers/auth-provider';
import { ActivityIndicator } from '../ActivityIndicator';
import { useCompareTriesOn } from '../video-compare/use-compare-tries-on';
import { GettingNote } from '../video-post/GettingNote';
import { PostPage } from '../video-post/PostPage';
import { useClimbVideoAccess } from '../video-post/use-climb-video-access';
import { usePageTop } from '../video-post/use-page-top';
import { storyColors } from '../story-player/story-palette';
import { useReviewText } from '../attempts/review-text';
import type { ClimbPick } from '../which-climb/climb-pick';
import type { HoldSteps } from '../which-climb/use-hold-search';
import { WhichClimb } from '../which-climb/WhichClimb';
import { CantPostView } from './CantPostView';
import { targetOf } from './chosen-target';
import { HurdleView } from './HurdleView';
import { SharedVideoCard } from './SharedVideoCard';
import { shareVideoStep, type Purpose } from './share-video-step';
import { useChosenClimb } from './use-chosen-climb';
import { useVideoLook } from './use-video-look';
import { useSharedMatch } from './use-shared-match';

// Only this part has the video player, which an app from before it can't load.
const HoldsOfSharedVideo = lazy(() => import('./HoldsOfSharedVideo'));

export type ShareVideoScreenProps = {
  /** Which video, in the app's memory. */
  id: string | undefined;
  onClose: () => void;
  onSignIn: () => void;
};

/**
 * "Which climb?": where a video that another app shared with us goes. The video lives as long as this screen,
 * or as long as the Post screen once it is posted. Nothing is drawn after that, so coming back from there
 * goes on to the app underneath.
 */
export function ShareVideoScreen({ id, onClose, onSignIn }: ShareVideoScreenProps) {
  const shared = useSharedVideo(id);
  const isFocused = useIsFocused();
  const isGone = shared === null;
  useEffect(() => {
    if (isGone && isFocused) {
      onClose();
    }
  }, [isGone, isFocused, onClose]);
  useFocusEffect(
    useCallback(() => {
      if (id !== undefined && getSharedVideo(id)?.stage.kind === 'used') {
        onClose();
      }
    }, [id, onClose]),
  );
  useEffect(() => {
    if (id !== undefined) {
      return () => dropSharedVideo(id);
    }
  }, [id]);
  return shared && shared.stage.kind !== 'used' ? (
    <OpenVideo key={shared.id} shared={shared} stage={shared.stage} onClose={onClose} onSignIn={onSignIn} />
  ) : null;
}

type OpenVideoProps = Omit<ShareVideoScreenProps, 'id'> & {
  shared: SharedVideo;
  stage: Exclude<SharedVideo['stage'], { kind: 'used' }>;
};

function OpenVideo({ shared, stage, onClose, onSignIn }: OpenVideoProps) {
  const { isAuthenticated } = useAuth();
  const { effectiveOffline: isOffline } = useConnectivity();
  const access = useClimbVideoAccess();
  const canCompare = useCompareTriesOn() === true;
  const client = useQueryClient();
  const generation = useAuthGeneration();
  const look = useVideoLook(stage.kind === 'ready' ? stage.uri : null, shared.arrivedMs);
  const [purpose, setPurpose] = useState<Purpose>('post');
  const step = shareVideoStep({
    isSignedIn: isAuthenticated,
    stage,
    look,
    access,
    isOffline,
    purpose,
  });
  if (step.kind === 'choose') {
    return (
      <ChooseClimb
        id={shared.id}
        looked={step.looked}
        bytes={step.bytes}
        purpose={purpose}
        onLeave={purpose === 'post' ? onClose : () => setPurpose('post')}
      />
    );
  }
  const bar = { title: '', leading: { kind: 'close', onPress: onClose } } as const;
  if (step.kind === 'cant-post') {
    return (
      <PostPage bar={bar}>
        <CantPostView
          video={look !== null && typeof look === 'object' ? <VideoCard looked={look} /> : null}
          reason={step.reason}
          onCompare={canCompare ? () => setPurpose('compare') : null}
          onAddLink={() => setPurpose('link')}
        />
      </PostPage>
    );
  }
  return (
    <PostPage bar={bar}>
      {step.kind === 'getting' ? (
        <Getting isCopying={stage.kind === 'copying'} />
      ) : (
        <HurdleView
          hurdle={step.hurdle}
          onSignIn={onSignIn}
          onRetry={() => void client.refetchQueries({ queryKey: videoAccessKey(generation) })}
        />
      )}
    </PostPage>
  );
}

/** Only the copy can take long. After that it is a moment, too short for words to read. */
function Getting({ isCopying }: { isCopying: boolean }) {
  const { t } = useTranslation('video');
  return isCopying ? (
    <GettingNote line={t('post.getting')} why={t('post.gettingLong')} />
  ) : (
    <View style={styles.getting}>
      <ActivityIndicator size="large" accessibilityLabel={t('post.getting')} />
    </View>
  );
}

const Still = ({ of }: { of: LookedAt }) => (
  <Image source={of.still} style={styles.still} contentFit="cover" accessible={false} />
);

function VideoCard({ looked }: { looked: LookedAt }) {
  const { video, filmedMs } = looked;
  return <SharedVideoCard still={<Still of={looked} />} seconds={video.seconds} filmedMs={filmedMs} />;
}

type ChooseClimbProps = {
  id: string;
  looked: LookedAt;
  bytes: number;
  purpose: Purpose;
  onLeave: () => void;
};

function ChooseClimb({ id, looked, bytes, purpose, onLeave }: ChooseClimbProps) {
  const { t } = useTranslation('video');
  const { timeOf } = useReviewText();
  const paddingTop = usePageTop();
  const isFocused = useIsFocused();
  const { video, filmedMs } = looked;
  const { logs, ...known } = useSharedMatch(id, looked, bytes);
  const lightSource = useMemo(() => ({ key: id, uri: video.uri }), [id, video.uri]);
  const toPlace = useMemo(() => ({ id, video, bytes, filmedMs }), [id, video, bytes, filmedMs]);
  const { choose, isBusy, sheet } = useChosenClimb(toPlace, purpose);
  const onChoose = useCallback((pick: ClimbPick) => choose(targetOf(pick)), [choose]);
  const renderHolds = useCallback(
    (steps: HoldSteps) => (
      <Suspense fallback={null}>
        <HoldsOfSharedVideo looked={looked} {...steps} />
      </Suspense>
    ),
    [looked],
  );
  return (
    <View style={[styles.page, { paddingTop }]}>
      <WhichClimb
        title={t('share.title')}
        leading={purpose === 'post' ? 'cancel' : 'back'}
        onLeave={onLeave}
        isFocused={isFocused}
        isShared
        lightSource={lightSource}
        video={<VideoCard looked={looked} />}
        picture={<Still of={looked} />}
        when={timeOf(looked)}
        known={known}
        logs={logs}
        isBusy={isBusy}
        busyLabel={t('post.getting')}
        onChoose={onChoose}
        renderHolds={renderHolds}
      />
      {sheet}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: storyColors.ground },
  getting: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  still: { width: '100%', height: '100%' },
});
