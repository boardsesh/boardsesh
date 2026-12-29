// The copy for Instagram while it is made (`components/video-post/use-reel-share.ts`). One that is ready within a second
// never says how far it is, so it has no row. What went wrong is said in the editor, where Share tries again.

import { commonWords } from './server-job-words';
import type { ScreenTask } from '../screen-task';

export type ReelExport = {
  /** One copy. */
  run: string;
  percent: number;
  /** The file is there, and Instagram opens next. */
  isMade: boolean;
  stop: () => void;
};

export const reelExportTask = ({ run, percent, isMade, stop }: ReelExport): ScreenTask => ({
  kind: 'reel-export',
  run,
  title: commonWords('longTasks.reelExport'),
  progress: { type: 'fraction', fraction: percent / 100 },
  state: { is: isMade ? 'done' : 'running' },
  // The editor opens inside a player and in a page of its own.
  home: { path: '' },
  ...(!isMade && { actions: { stop } }),
});
