// The app's one video queue, connected to this phone. Nothing here runs, and nothing is read, before
// an account signs in: then it is one read of that account's record.

import { randomUUID } from 'expo-crypto';
import { Platform } from 'react-native';
import { reportHandledError } from '../error-reporting';
import { readLocalUserId } from '../local-user-id';
import { climbVideoServer, explainTrouble } from './climb-video-server';
import { keptVideo, keptVideos } from './kept-videos';
import { watchPhone } from './phone-state';
import { createPostEngine } from './post-engine';
import { postStorage } from './post-storage';
import { createPostViews } from './post-views';
import { videoParts } from './video-parts';

export const videoPosts = createPostEngine({
  storage: postStorage,
  files: keptVideos,
  parts: videoParts,
  systemCarriesOn: Platform.OS === 'ios',
  server: climbVideoServer,
  explain: explainTrouble,
  // From the token itself, which is what the request is signed with, never from a cached profile.
  isOwner: async (owner) => (await readLocalUserId().catch(() => undefined)) === owner,
  watchPhone,
  makeId: randomUUID,
  now: () => Date.now(),
  setTimer: (run, ms) => setTimeout(run, ms),
  clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  report: (error) => reportHandledError(error, { tags: { source: 'video-post' } }),
});

export const postViews = createPostViews(videoPosts.getState, ({ owner, file }) => keptVideo(owner, file).uri);
