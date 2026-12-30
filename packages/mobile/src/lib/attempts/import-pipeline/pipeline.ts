import { onlineManager } from '@tanstack/react-query';
import { addLowPowerModeListener, isLowPowerModeEnabledAsync } from 'expo-battery';
import { randomUUID } from 'expo-crypto';
import { Paths } from 'expo-file-system';
import { AppState, Platform } from 'react-native';
import { videoLibrary } from '../../../../modules/video-intake/src/library';
import { getDatabaseHandle } from '../../../db';
import { readVideoTicksLocal } from '../../../db/queries/video-ticks-local';
import { videoPosts } from '../../video-post/video-posts';
import { canSplit } from '../can-split';
import { subscribeArchive } from '../changes';
import { cloudDownloads } from '../cloud-downloads';
import { canCheckEndings, endingScan } from '../ending-scan-engine';
import { reserve } from '../import-job';
import { readTurns } from '../read-ending';
import { readSessionLogNames } from '../session-log-names';
import { currentArchive } from '../use-archive';
import { createImportPipeline } from './engine';
import { isImportWizardOn } from './flag';

const library = videoLibrary;

const onAppState = (wanted: 'active' | 'background') => (listener: () => void) => {
  const subscription = AppState.addEventListener('change', (state) => {
    if (state === wanted) {
      listener();
    }
  });
  return () => subscription.remove();
};

/**
 * The app's one import pipeline. A caller hands it the picker:
 * `importPipeline.start((opening) => openIntake({ ...opening, way }), { session })`.
 */
export const importPipeline = createImportPipeline({
  isOn: isImportWizardOn,
  library: currentArchive,
  subscribeLibrary: subscribeArchive,
  isInFront: () => AppState.currentState === 'active',
  subscribeFront: onAppState('active'),
  subscribeNetwork: (listener) => onlineManager.subscribe(listener),
  newId: randomUUID,
  roomLeft: () => Paths.availableDiskSpace - reserve,
  access: async () => (library ? library.access() : 'denied'),
  giveAccess: library ? async () => (await library.extend()).chosen : null,
  // The phone's picker doesn't hand over ids yet, and nothing opens a video for copying by one. Until the native half
  // is there, whatever had not landed when the app ended has to be picked again.
  reopen: null,
  cloud: cloudDownloads,
  match: {
    isOffline: () => !onlineManager.isOnline(),
    readLocalTicks: async (archive) => {
      const db = getDatabaseHandle();
      return db ? readVideoTicksLocal(db, archive.owner) : null;
    },
    readSessionLogNames,
  },
  isPosting: videoPosts.isPosting,
  // Android has no check of how videos end yet.
  check:
    Platform.OS === 'ios' && canCheckEndings()
      ? {
          scan: endingScan,
          turns: { canRead: canSplit, read: readTurns },
          isLowPower: isLowPowerModeEnabledAsync,
          subscribeLowPower: (listener) => {
            const subscription = addLowPowerModeListener(listener);
            return () => subscription.remove();
          },
          subscribeAway: onAppState('background'),
        }
      : null,
});
