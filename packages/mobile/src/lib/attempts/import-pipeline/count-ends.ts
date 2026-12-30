import { videoImportEnded, type VideoImportResult } from '@boardsesh/analytics';
import { trackVideoImport } from '../../track-video-import';
import type { ImportRun, RunPhase } from './state';

const ENDINGS: Partial<Record<RunPhase, VideoImportResult>> = {
  ready: 'ready',
  'needs-look': 'needs-look',
  failed: 'failed',
  stopped: 'stopped',
};

type Runs = { subscribe: (listener: () => void) => () => void; snapshot: () => ImportRun | null };

/**
 * Counts each import once, when this launch sees it end. One that was over when the app started is not counted again,
 * and neither is one whose questions they answer later.
 */
export function countImportEnds(runs: Runs): () => void {
  const counted = new Set<string>();
  let openId: string | null = null;
  const look = () => {
    const run = runs.snapshot();
    if (!run || counted.has(run.id)) {
      return;
    }
    const result = ENDINGS[run.phase];
    if (!result) {
      openId = run.id;
    } else if (run.id === openId) {
      counted.add(run.id);
      const { autoFiled, needsLook } = run.filing;
      trackVideoImport(videoImportEnded({ result, filed: autoFiled, needsLook }));
    }
  };
  look();
  return runs.subscribe(look);
}
