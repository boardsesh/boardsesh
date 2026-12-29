import { onlineManager } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { Paths } from 'expo-file-system';
import { AppState } from 'react-native';
import { videoIntake } from '../../../../modules/video-intake/src';
import { videoLibrary } from '../../../../modules/video-intake/src/library';
import { getDatabaseHandle } from '../../../db';
import { readVideoTicksLocal } from '../../../db/queries/video-ticks-local';
import { subscribeArchive } from '../changes';
import { cloudDownloads } from '../cloud-downloads';
import { reserve } from '../import-job';
import { releaseJobsWith, reopenAssetsWith } from '../picked-copies';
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
  reopen: reopenAssetsWith(videoIntake),
  releaseJobs: releaseJobsWith(videoIntake),
  cloud: cloudDownloads,
  match: {
    isOffline: () => !onlineManager.isOnline(),
    readLocalTicks: async (archive) => {
      const db = getDatabaseHandle();
      return db ? readVideoTicksLocal(db, archive.owner) : null;
    },
    readSessionLogNames,
  },
});
