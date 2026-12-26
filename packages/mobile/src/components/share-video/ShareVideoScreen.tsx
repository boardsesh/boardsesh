import { useCallback, useEffect, useMemo, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { useFocusEffect, useIsFocused } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useDebouncedSearchQuery } from '../../hooks/use-debounced-search-query';
import { useConnectivity } from '../../lib/connectivity/use-connectivity';
import type { LookedAt } from '../../lib/share-video/look-at-video';
import { dropSharedVideo } from '../../lib/share-video/receive-video';
import { getSharedVideo, type SharedVideo } from '../../lib/share-video/shared-video-store';
import { useSharedVideo } from '../../lib/share-video/use-shared-video';
import { videoAccessKey } from '../../lib/video-post/video-access-key';
import { useAuth } from '../../providers/auth-provider';
import { useFeatureFlagsResolved } from '../../providers/feature-flags-provider';
import { ActivityIndicator } from '../ActivityIndicator';
import { useCompareTriesOn } from '../video-compare/use-compare-tries-on';
import { GettingNote } from '../video-post/GettingNote';
import { PostPage } from '../video-post/PostPage';
import { useClimbVideoAccess } from '../video-post/use-climb-video-access';
import { CantPostView } from './CantPostView';
import { targetOf, type ClimbItem } from './chosen-target';
import { ClimbChoiceRow } from './ClimbChoiceRow';
import { HurdleView } from './HurdleView';
import { SharedVideoCard } from './SharedVideoCard';
import { shareVideoStep, type Purpose } from './share-video-step';
import { useChosenClimb } from './use-chosen-climb';
import { useVideoLook } from './use-video-look';
import { useWhichClimb } from './use-which-climb';
import { WhichClimbView } from './WhichClimbView';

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
  const areFlagsKnown = useFeatureFlagsResolved();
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
    areFlagsKnown,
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
        isOffline={isOffline}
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

function VideoCard({ looked }: { looked: LookedAt }) {
  const { still, video, filmedMs } = looked;
  return (
    <SharedVideoCard
      still={<Image source={still} style={styles.still} contentFit="cover" accessible={false} />}
      seconds={video.seconds}
      filmedMs={filmedMs}
    />
  );
}

type ChooseClimbProps = {
  id: string;
  looked: LookedAt;
  bytes: number;
  purpose: Purpose;
  isOffline: boolean;
  onLeave: () => void;
};

function ChooseClimb({ id, looked, bytes, purpose, isOffline, onLeave }: ChooseClimbProps) {
  const [text, setText] = useState('');
  const { debouncedSearchQuery: name } = useDebouncedSearchQuery(text);
  const list = useWhichClimb(looked.filmedMs, name, isOffline);
  const { video, filmedMs } = looked;
  const toPlace = useMemo(() => ({ id, video, bytes, filmedMs }), [id, video, bytes, filmedMs]);
  const { choose, isBusy, sheet } = useChosenClimb(toPlace, purpose);
  const isFocused = useIsFocused();
  const hasStepBack = purpose !== 'post';
  useEffect(() => {
    if (!isFocused || !hasStepBack) {
      return;
    }
    // Android's Back is the same as the one in the bar. Without a step back it closes the screen by itself.
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!isBusy) {
        onLeave();
      }
      return true;
    });
    return () => back.remove();
  }, [isFocused, hasStepBack, isBusy, onLeave]);
  const onChoose = useCallback((item: ClimbItem) => choose(targetOf(item)), [choose]);
  const renderClimb = useCallback((item: ClimbItem) => <ClimbChoiceRow item={item} onChoose={onChoose} />, [onChoose]);
  return (
    <>
      <WhichClimbView
        hasStepBack={hasStepBack}
        onLeave={onLeave}
        video={<VideoCard looked={looked} />}
        text={text}
        onChangeText={setText}
        name={name}
        list={list}
        isOffline={isOffline}
        isBusy={isBusy}
        renderClimb={renderClimb}
      />
      {sheet}
    </>
  );
}

const styles = StyleSheet.create({
  getting: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  still: { width: '100%', height: '100%' },
});
