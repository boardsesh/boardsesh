import type { ProgressTone, TaskProgress } from '../../task-progress/types';

/** `fraction` is null while nobody knows how far it is. */
export type HomeImportProgress = { fraction: TaskProgress; tone: ProgressTone };

/** What Home says about a video import. `title` and `status` are the words that the import has for itself. */
export type HomeImportState =
  | { kind: 'importing'; title: string; status: string; progress: HomeImportProgress }
  | {
      kind: 'look';
      count: number;
      /** On their climbs without a tap. */
      filed: number;
      /** What it still does meanwhile. */
      status: string | null;
      progress: HomeImportProgress | null;
    }
  /** It asks something first, or some videos were left out. */
  | { kind: 'question'; title: string }
  | { kind: 'done'; title: string; toPost: number }
  /** Failed or stopped. */
  | { kind: 'ended'; title: string; status: string; canRetry: boolean };
