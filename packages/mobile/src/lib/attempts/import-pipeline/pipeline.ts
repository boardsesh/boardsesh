import { onlineManager } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { Paths } from 'expo-file-system';
import { AppState } from 'react-native';
import { videoLibrary } from '../../../../modules/video-intake/src/library';
import { getDatabaseHandle } from '../../../db';
import { readVideoTicksLocal } from '../../../db/queries/video-ticks-local';
import { subscribeArchive } from '../changes';
import { cloudDownloads } from '../cloud-downloads';
import { currentReadings, viewScan } from '../ending-scan-readings';
import { endingScan } from '../ending-scan-engine';
import { reserve } from '../import-job';
import { readSessionLogNames } from '../session-log-names';
import { currentArchive } from '../use-archive';
import { createImportPipeline } from './engine';
import { isImportWizardOn } from './flag';

const library = videoLibrary;

/**
 * The app's one import pipeline. A caller hands it the picker:
 * `importPipeline.start((opening) => openIntake({ ...opening, way }), { session })`.
 */
export const importPipeline = createImportPipeline({
  isOn: isImportWizardOn,
  library: currentArchive,
  subscribeLibrary: subscribeArchive,
  isInFront: () => AppState.currentState === 'active',
  subscribeFront: (onFront) => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        onFront();
      }
    });
    return () => subscription.remove();
  },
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
  isBeingRead: endingScan.isBeingRead,
  sendCheck: {
    subscribe: endingScan.subscribe,
    read: (archive, clips) => {
      const { archive: owner, readings, requested } = endingScan.state();
      if (owner !== archive || !readings.size) {
        return {};
      }
      return {
        readScan: (videos, outcomes) => viewScan({ clips: videos, readings, outcomes, requested, isRunning: false }),
        playbackLengths: currentReadings(clips, readings).playbackLengths,
      };
    },
  },
});
