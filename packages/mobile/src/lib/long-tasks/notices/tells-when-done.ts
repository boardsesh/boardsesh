import { hasEnded, type TaskKind, type TaskRecord } from '@boardsesh/long-tasks';
import { isImportWizardOn } from '../../attempts/import-pipeline/flag';
import { downloadWork, postingWork, scanWork } from '../../background-work/shared-work';

/**
 * The kinds that say `never` because a message of their own tells how they ended (`notifications/posted-video-notice.ts`,
 * `scan-done-notice.ts`, `download-done-notice.ts`). That one needs the phone's permission too, and only goes out where the system can keep the
 * app running for them.
 */
const OWN_NOTICE: Partial<Record<TaskKind, () => boolean>> = {
  'video-post': postingWork.isAvailable,
  'ending-scan': scanWork.isAvailable,
  'board-download': downloadWork.isAvailable,
  // `notifications/import-done-notice.ts`, for the import of the wizard. The one before it has none.
  'video-import': isImportWizardOn,
};

/**
 * Whether the climber would hear about this task while away, once they allow notifications: from us, or from the server.
 * Not a server job that only we could tell about (an export): its poller asks with the app in front only.
 */
export function tellsWhenDone({ kind, notifyOnDone, origin, state, tier }: TaskRecord): boolean {
  if (origin !== 'user' || hasEnded(state)) {
    return false;
  }
  switch (notifyOnDone) {
    case 'never':
      return OWN_NOTICE[kind]?.() ?? false;
    case 'failure-only':
      return true;
    case 'when-away':
      return !(tier.is === 'keeps-going' && tier.via === 'server');
  }
}
