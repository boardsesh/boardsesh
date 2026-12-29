// The video of a comparison while it is made (`components/video-compare/use-share-comparison.ts`). It needs the page:
// leaving stops it, and what went wrong is said in a dialog with Try again in it, after which the work is gone.

import { commonWords } from './server-job-words';
import type { ScreenTask } from '../screen-task';

export type CompareExport = {
  /** The account whose comparison it is, and which one. */
  owner: string;
  id: string;
  /** Changes with every go. */
  go: number;
  percent: number;
  /** The file is there. It goes to the share sheet, Photos or Instagram next. */
  isMade: boolean;
  stop: () => void;
};

export const compareExportTask = ({ owner, id, go, percent, isMade, stop }: CompareExport): ScreenTask => ({
  kind: 'compare-export',
  run: `${id}:${go}`,
  owner,
  title: commonWords('longTasks.compareExport'),
  progress: { type: 'fraction', fraction: percent / 100 },
  state: { is: isMade ? 'done' : 'running' },
  home: { path: '/compare', params: { id } },
  ...(!isMade && { actions: { stop } }),
});
