// The app's one video queue, connected to this phone. Nothing here runs, and nothing is read, before
// an account signs in: then it is one read of that account's record.

import { randomUUID } from 'expo-crypto';
import { Platform } from 'react-native';
import { captureAuthCredentialGeneration } from '../auth-store';
import { reportHandledError } from '../error-reporting';
import { isSignedInAs } from '../is-signed-in-as';
import { climbVideoServer, explainTrouble } from './climb-video-server';
import { keptVideo, keptVideos } from './kept-videos';
import { watchPhone } from './phone-state';
import { createPostEngine } from './post-engine';
import { createPostJobs } from './post-jobs';
import { jobStorage, postStorage } from './post-storage';
import { createPostViews } from './post-views';
import { preparesWith } from './posts-at-work';
import { withJobs } from './posts-with-jobs';
import { queueOfJobs } from './queue-of-jobs';
import { videoParts } from './video-parts';

const report = (error: unknown) => reportHandledError(error, { tags: { source: 'video-post' } });

const queue = createPostEngine({
  storage: postStorage,
  files: keptVideos,
  parts: videoParts,
  systemCarriesOn: Platform.OS === 'ios',
  server: climbVideoServer,
  explain: explainTrouble,
  isOwner: isSignedInAs,
  watchPhone,
  makeId: randomUUID,
  now: () => Date.now(),
  setTimer: (run, ms) => setTimeout(run, ms),
  clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  report,
});

const jobs = createPostJobs({
  makeId: randomUUID,
  report,
  storage: jobStorage,
  ...queueOfJobs(queue),
  session: captureAuthCredentialGeneration,
});

export const { posts: videoPosts, views: postViews } = withJobs(
  queue,
  createPostViews(queue.getState, ({ owner, file }) => keptVideo(owner, file).uri),
  jobs,
);

preparesWith({
  stop: jobs.stop,
  left: () => jobs.views().filter(({ status }) => status.kind !== 'failed' || status.canTryAgain).length,
});
