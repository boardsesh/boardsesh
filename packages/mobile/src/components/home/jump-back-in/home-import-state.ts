import type { ProgressTone, TaskProgress } from '../../task-progress/types';

/** `fraction` is null while nobody knows how far it is. */
export type HomeImportProgress = { fraction: TaskProgress; tone: ProgressTone };

/** What Home says about a video import. `title` and `status` are the words that the import has for itself. */
export type HomeImportState =
  /** `canCheck`: it waits, and there are questions that can be answered meanwhile. */
  | { kind: 'importing'; title: string; status: string; progress: HomeImportProgress; canCheck?: boolean }
  | {
      kind: 'look';
      count: number;
      /** On their climbs without a tap. */
      filed: number;
      /** What it still does meanwhile. */
      status: string | null;
      progress: HomeImportProgress | null;
    }
  /** It asks something first. */
  | { kind: 'question'; title: string }
  | {
      kind: 'done';
      title: string;
      /** Null while the videos are read. The card has the room for what comes. */
      toPost: number | null;
      /** How many videos there are pictures of, for the room that they take. */
      saved: number;
    }
  /** Failed or stopped. */
  | { kind: 'ended'; title: string; status: string; canRetry: boolean };

/** Over, or up to the climber. Not while it comes in or asks something. */
export const canHide = ({ kind }: HomeImportState) => kind !== 'importing' && kind !== 'question';
