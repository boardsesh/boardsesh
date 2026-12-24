import { randomUUID } from 'expo-crypto';
import { Platform } from 'react-native';
import { subscribeAuthCredentialGenerationChanges } from '../auth-store';
import { nowMs } from '../clock';
import type { IncomingVideo } from './incoming-video';
import {
  allSharedVideos,
  changeSharedVideo,
  forgetSharedVideo,
  getSharedVideo,
  getUnopenedVideo,
  putSharedVideo,
} from './shared-video-store';
import { deleteVideo, NoSharedVideo, stopWaiting, sweepSharedVideos, takeInVideo } from './shared-video-files';

let hasStarted = false;
/** The extension gives every share a name of its own. */
let lastFromExtension: string | null = null;

/** Once per run of the app, before anything is taken in. */
export function startSharedVideos(): void {
  if (hasStarted) {
    return;
  }
  hasStarted = true;
  const left = sweepSharedVideos(nowMs());
  if (left) {
    putSharedVideo({ ...left, isUnclaimed: true, isOpened: false });
  }
  // Somebody signed out, and their videos go with them. One that nobody has claimed is for whoever signs in.
  subscribeAuthCredentialGenerationChanges(() =>
    allSharedVideos()
      .filter(({ isUnclaimed }) => !isUnclaimed)
      .forEach(({ id }) => dropSharedVideo(id)),
  );
}

/** The climber is done with it. Its file goes too, unless it was posted or is in Compare. */
export function dropSharedVideo(id: string): void {
  const video = getSharedVideo(id);
  forgetSharedVideo(id);
  // One that is still being copied goes as soon as it is there.
  if (video?.stage.kind === 'ready') {
    deleteVideo(video.stage.uri);
  }
}

/** Somebody else looks after the file from here on. */
export const markVideoUsed = (id: string): void => changeSharedVideo(id, { stage: { kind: 'used' } });

/** Its screen opens, for the climber who is signed in. */
export function openSharedVideo(id: string): void {
  const video = getSharedVideo(id);
  if (!video) {
    return;
  }
  const { stage } = video;
  changeSharedVideo(id, {
    isOpened: true,
    isUnclaimed: false,
    stage: stage.kind === 'ready' ? { ...stage, uri: stopWaiting(stage.uri) } : stage,
  });
}

/** Takes in what another app just shared. It never waits: the app that lent it can take it back any moment. */
export function receiveVideo(incoming: IncomingVideo, isSignedIn: boolean): void {
  startSharedVideos();
  if (Platform.OS === 'ios' && incoming.kind === 'one') {
    // expo-share-intent asks for a share when its address comes in and when the app comes to the front, so
    // one share can arrive twice. The second time its file has moved, which would look like a broken video.
    if (incoming.path === lastFromExtension) {
      return;
    }
    lastFromExtension = incoming.path;
  }
  // Shared again before the first one had a screen. The last one counts.
  const earlier = getUnopenedVideo();
  if (earlier) {
    dropSharedVideo(earlier.id);
  }
  const arrival = { id: randomUUID(), arrivedMs: nowMs(), isUnclaimed: !isSignedIn };
  if (incoming.kind === 'several') {
    putSharedVideo({ ...arrival, stage: { kind: 'failed', problem: 'several' }, isOpened: false });
    return;
  }
  putSharedVideo({ ...arrival, stage: { kind: 'copying' }, isOpened: false });
  void takeInVideo(incoming, arrival).then(
    ({ uri, bytes }) => {
      const video = getSharedVideo(arrival.id);
      if (!video) {
        deleteVideo(uri);
        return;
      }
      changeSharedVideo(arrival.id, {
        stage: { kind: 'ready', uri: video.isOpened ? stopWaiting(uri) : uri, bytes },
      });
    },
    (error: unknown) => {
      const problem = error instanceof NoSharedVideo ? error.problem : 'unreadable';
      changeSharedVideo(arrival.id, { stage: { kind: 'failed', problem } });
    },
  );
}
