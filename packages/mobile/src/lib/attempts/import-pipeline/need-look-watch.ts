import type { ReviewClip } from '../review';
import { catchUp } from './auto-file';
import type { PipelinePorts } from './ports';
import type { RunRecord } from './run-record';

/** Saving a pile tells several times in a row. */
const settleMs = 300;

/** The run rests, and some of its videos still need the climber. A logbook that is not known is waited for elsewhere. */
const needsLook = ({ isRetired, archive, now: { phase, match } }: RunRecord) =>
  !isRetired &&
  archive.current() &&
  (phase === 'needs-look' || phase === 'waiting') &&
  match !== null &&
  match.isLogbookKnown &&
  match.needLook.size > 0;

/** What the climber can change about a video that waits. */
const markOf = (clips: readonly ReviewClip[]) =>
  JSON.stringify(clips.map(({ id, project, outcome, missing }) => [id, project, outcome, missing]));

/**
 * The engine looks at the review again after every change (`catchUp`), by the logbook as it was. A climber who answers
 * for a video often logs it too, and that can settle the others. So after a change to a video that needs a look, this
 * has `catchUp` read the logbook again. `follow` hears of every change to the live run, and listens to the app only
 * while that run needs it.
 */
export function createNeedLookWatch(ports: PipelinePorts) {
  let followed: RunRecord | null = null;
  let leave: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The videos of a run that needed a look, as they were when the logbook was asked for last. */
  const seen = new WeakMap<RunRecord, string>();

  const look = async (record: RunRecord) => {
    // Without what was answered or filed just now.
    await catchUp(record, ports);
    const clips = await record.archive.reviewClips();
    if (followed !== record || !needsLook(record)) {
      return;
    }
    const mark = markOf(clips.filter(({ id }) => record.now.match?.needLook.has(id)));
    if (seen.get(record) !== mark) {
      seen.set(record, mark);
      record.isLogbookOld = true;
      await catchUp(record, ports);
    }
  };

  const lookSoon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (followed) {
        // What can't be read now is still there at the next change.
        look(followed).catch(() => {});
      }
    }, settleMs);
  };

  return {
    follow(live: RunRecord | null) {
      const next = live && needsLook(live) ? live : null;
      if (next === followed) {
        return;
      }
      clearTimeout(timer);
      leave?.();
      leave = null;
      followed = next;
      if (next) {
        leave = ports.subscribeLibrary(lookSoon);
        if (seen.has(next)) {
          // It was away behind an open picker.
          lookSoon();
        }
      }
    },
  };
}
