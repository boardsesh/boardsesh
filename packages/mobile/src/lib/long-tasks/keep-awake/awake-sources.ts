import type { TaskKind } from '@boardsesh/long-tasks';
import { isDownloadKeepAwakeActive, subscribeDownloadKeepAwake } from '../../../offline/download-keep-awake-store';
import { subscribeArchive } from '../../attempts/changes';
import { cloudDownloads } from '../../attempts/cloud-downloads';
import { scanRun } from '../../attempts/scan-run';
import { currentArchive } from '../../attempts/use-archive';
import { isCutting, subscribeCutting } from '../../video-post/cutting';

type Subscribe = (listener: () => void) => () => void;

/** Work that stops when the phone locks, and how to hear when it is at it. */
export type AwakeSource = {
  /** The name of its hold on the screen: its own, so letting it go leaves every other one alone. */
  readonly tag: string;
  readonly isNeeded: () => boolean;
  readonly subscribe: Subscribe;
};

const isCloudMoving = (): boolean => {
  const archive = currentArchive();
  if (!archive) {
    return false;
  }
  return [...cloudDownloads(archive).queue.current().items.values()].some(({ state }) => state === 'fetching');
};

/** The queue belongs to the archive, and another account opens another one. */
const subscribeCloud: Subscribe = (listener) => {
  let followed: ReturnType<typeof currentArchive> = null;
  let leaveQueue = () => {};
  const follow = () => {
    const archive = currentArchive();
    if (archive !== followed) {
      leaveQueue();
      followed = archive;
      leaveQueue = archive ? cloudDownloads(archive).queue.subscribe(listener) : () => {};
    }
    listener();
  };
  const leaveArchive = subscribeArchive(follow);
  follow();
  return () => {
    leaveArchive();
    leaveQueue();
  };
};

/**
 * What each kind needs from the screen while it runs in front of the climber. A new `TaskKind` doesn't compile until it
 * says so here.
 *
 * - A source: the policy holds the screen on, wherever they are in the app.
 * - `its-own`: its page or its engine does, because it depends on what is open there. The policy leaves it alone.
 * - `never`: nothing is lost when the phone locks, or nothing has ever held it on.
 */
export const AWAKE: Readonly<Record<TaskKind, AwakeSource | 'its-own' | 'never'>> = {
  // Only while a copy is made: sending goes on without the screen.
  'video-post': { tag: 'video-post', isNeeded: isCutting, subscribe: subscribeCutting },
  // iOS stops the app with the screen, and the videos with it.
  'cloud-download': { tag: 'icloud-videos', isNeeded: isCloudMoving, subscribe: subscribeCloud },
  // Before iOS 26 a phone that locks itself pauses the check. A pause, a stop and the end all end the run.
  'ending-scan': { tag: 'ending-scan', isNeeded: () => scanRun.now() !== null, subscribe: scanRun.subscribe },
  // How long, for whom and after how much silence it lets go is all in `offline/download-keep-awake.ts` (#4310).
  'board-download': {
    tag: 'offline-download',
    isNeeded: isDownloadKeepAwakeActive,
    subscribe: subscribeDownloadKeepAwake,
  },
  // The page that brings the copies in, with that page in front.
  'video-import': 'its-own',
  // `use-turn-review`, with that page in front.
  'find-tries': 'its-own',
  // `SharingPage`, for as long as it is open.
  'compare-export': 'its-own',
  // `InstagramEditorView`, for as long as it is open.
  'reel-export': 'its-own',
  // `wled-installer/native.ts`, while it writes.
  'wled-install': 'its-own',
  'logbook-import': 'never',
  'moonboard-import': 'never',
  'spray-detection': 'never',
  'data-export': 'never',
  'file-logbook-import': 'never',
  'spray-photo-upload': 'never',
};

export const awakeSources = (): readonly AwakeSource[] =>
  Object.values(AWAKE).filter((need): need is AwakeSource => typeof need === 'object');
