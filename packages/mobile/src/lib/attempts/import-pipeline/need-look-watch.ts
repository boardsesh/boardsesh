import type { ReviewClip } from '../review';
import { subscribeBridge } from './bridge';
import { matchRun } from './match-run';
import type { PipelinePorts } from './ports';
import type { RunRecord } from './run-record';
import { idsOf, type RunMatch } from './state';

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

/** Without the videos that left the review: they were filed or removed, whatever the logbook says. */
function withoutFiled(match: RunMatch, waiting: ReadonlySet<string>): RunMatch {
  const still = (ids: ReadonlySet<string>) => new Set([...ids].filter((id) => waiting.has(id)));
  return { ...match, sure: still(match.sure), needLook: still(match.needLook) };
}

/**
 * The climber answers in the review, and nothing tells the run. This looks again after a change to the run's own
 * videos, without a phase of its own: the run ends as `ready` with the last answer. `follow` hears of every change to
 * the live run, and listens to the app only while that run needs it.
 */
export function createNeedLookWatch(ports: Pick<PipelinePorts, 'subscribeLibrary' | 'subscribeNetwork' | 'match'>) {
  let followed: RunRecord | null = null;
  let leaves: (() => void)[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** The videos of a run as they were matched last. */
  const seen = new WeakMap<RunRecord, string>();

  const look = async (record: RunRecord) => {
    const { archive } = record;
    const ids = new Set(idsOf(record.now.videos, 'landed'));
    const clips = (await archive.reviewClips()).filter(({ id }) => ids.has(id));
    const mark = markOf(clips);
    if (followed !== record || !needsLook(record) || seen.get(record) === mark) {
      return;
    }
    seen.set(record, mark);
    const { match, preset } = record.now;
    if (!match) {
      return;
    }
    const isOurs = record.takeTurn();
    const waiting = new Set(clips.map(({ id }) => id));
    const left = withoutFiled(match, waiting);
    if (left.needLook.size === 0 || preset) {
      // On one climb from the start: only an answer was missing.
      const unanswered = new Set(clips.flatMap(({ id, project, outcome }) => (project && outcome ? [] : [id])));
      const needLook = new Set([...left.needLook].filter((id) => unanswered.has(id)));
      record.show({ match: { ...left, needLook } });
      record.end();
      return;
    }
    record.show({ match: left });
    const { session } = record;
    const found = await matchRun({ archive, ports: ports.match, ids, session, isWanted: isOurs });
    if (!found || !isOurs()) {
      return;
    }
    if (found.match.isLogbookKnown) {
      record.show(found);
      record.end();
    } else {
      // Good for nothing next to the full match from before. Again with the signal or the providers.
      seen.delete(record);
    }
  };

  const cancel = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const lookSoon = () => {
    cancel();
    timer = setTimeout(() => {
      timer = null;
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
      cancel();
      leaves.forEach((leave) => leave());
      leaves = [];
      followed = next;
      if (next) {
        leaves = [ports.subscribeLibrary(lookSoon), ports.subscribeNetwork(lookSoon), subscribeBridge(lookSoon)];
        if (seen.has(next)) {
          // It was away behind an open picker.
          lookSoon();
        }
      }
    },
  };
}
