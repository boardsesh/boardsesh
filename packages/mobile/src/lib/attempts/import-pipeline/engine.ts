import { retryOwnImport, stopOwnImport } from '../import-job';
import { claimImports, importJob, isImportBusy, subscribeImport } from '../import-job-state';
import type { Archive } from '../archive';
import { bringInto } from '../review-session';
import { tellListeners } from '../tell-listeners';
import { subscribeBridge } from './bridge';
import { catchUp, readOwed } from './auto-file';
import { bringCopies, bringPicked } from './bring-in';
import type { CheckPass } from '../check-questions/types';
import { readFilings } from './filings';
import { canKnowMore, checkFiled, finishRun, hasUnchecked } from './finish-run';
import { RunJournal } from './journal';
import { createNeedLookWatch } from './need-look-watch';
import type { PipelinePorts } from './ports';
import { writePreset } from './preset-write';
import { canResume, planResume } from './resume-plan';
import { RunRecord } from './run-record';
import { createUndo } from './undo';
import {
  idsOf,
  isBringingIn,
  isWorking,
  phasesOf,
  type ImportRun,
  type OpenPicked,
  type PipelineAnswer,
  type StartOptions,
} from './state';

/** `unavailable`: nobody is signed in, or this phone keeps no videos. */
export type StartOutcome = 'started' | 'dismissed' | 'busy' | 'unavailable';
/** After `busy` and `later` it is taken up by itself, once nothing else brings in videos and the app is in front. */
export type ResumeOutcome = 'resumed' | 'nothing' | 'busy' | 'later';

/** After a restart no pick is open any more. */
const nothingOpen = () => {};

/** One import at a time, outside React. It goes on whatever screen the climber is on, as long as the app runs. */
export function createImportPipeline(ports: PipelinePorts) {
  const listeners = new Set<() => void>();
  const needLook = createNeedLookWatch(ports);
  let live: RunRecord | null = null;
  /**
   * A run that was done when the app ended, while a check reads what it had filed unread. Nobody sees it: its row was
   * over before the restart.
   */
  let behind: RunRecord | null = null;
  let isListening = false;
  /** What the journal of this account said about a Stop. A run that is over is not taken up, so nothing else tells. */
  let left: { archive: Archive; stopped: string | null } | null = null;
  /** What the last launch left has not been taken up yet. */
  let isResumeOwed = false;
  let isClaiming = false;
  /** While the picker is open: gives the run from before its place back. */
  let closePicking: (() => void) | null = null;
  let resuming: Promise<ResumeOutcome> | null = null;

  const tell = () => {
    // First, so that nobody who hears about it starts another import.
    if (live && isBringingIn(live.now.phase) && !live.isRetired) {
      claimImports(live.claim);
      isClaiming = true;
    } else if (isClaiming) {
      claimImports(null);
      isClaiming = false;
    }
    needLook.follow(live);
    tellListeners(listeners);
  };
  const snapshot = (): ImportRun | null => (live?.archive.current() ? live.now : null);
  const put = (record: RunRecord | null) => {
    live = record;
    tell();
  };
  /** Why the check stands still, also of a run that was done before the app started (`behind`). */
  const checkHold = () => {
    const record = live ?? behind;
    return record?.archive.current() ? (record.now.check?.hold ?? null) : null;
  };
  let heldBehind: ReturnType<typeof checkHold> = null;
  const onChangeOf = (id: string) => () => {
    if (live?.now.id === id) {
      tell();
    } else if (!live && heldBehind !== checkHold()) {
      heldBehind = checkHold();
      tellListeners(listeners);
    }
  };
  const carryOn = (record: RunRecord, from: 'cloud' | 'matching' = 'cloud') => finishRun(record, ports, from);

  const endsOf = (record: RunRecord) => ({
    onOver: (isCut: boolean) => {
      if (isCut) {
        halt(record);
      } else {
        void carryOn(record);
      }
    },
    onBusy: () => {
      record.takeTurn();
      record.enter('copying');
    },
  });

  function halt(record: RunRecord) {
    record.cloud?.stop();
    record.retire();
    record.enter('stopped', { questions: [], waitingFor: null, check: null });
  }

  const dropBehind = () => {
    behind?.retire();
    behind = null;
  };

  /** Whatever it waited for can be here now. */
  const lookAgain = () => {
    if (behind && !behind.archive.current()) {
      dropBehind();
    }
    if (!live) {
      return;
    }
    if (!live.archive.current()) {
      // Another login never sees it, not even that it was there. `ArchiveRuntime` drops its journal.
      live.retire();
      put(null);
    } else if (
      live.now.waitingFor === 'logbook' ||
      (live.now.phase === 'checking' && live.now.match && canKnowMore(live, ports))
    ) {
      // The check goes on meanwhile.
      void carryOn(live, 'matching');
    } else {
      void catchUp(live, ports);
    }
  };

  /** The signal or the app is back, so it is worth another try. */
  const lookAfresh = () => {
    live?.filings.tryAllAgain();
    lookAgain();
  };
  function listen() {
    if (isListening) {
      return;
    }
    isListening = true;
    ports.subscribeLibrary(lookAgain);
    ports.subscribeNetwork(lookAfresh);
    ports.subscribeFront(() => {
      if (isResumeOwed) {
        void resume();
      } else {
        lookAfresh();
      }
    });
    // The review was bringing in videos.
    subscribeImport(() => {
      if (isResumeOwed && !live && !isImportBusy()) {
        void resume();
      }
    });
    subscribeBridge(lookAgain);
    ports.check?.subscribeAway(() => {
      live?.forgetTap();
    });
    ports.check?.subscribeLowPower(() => {
      const record = live ?? behind;
      if (!record?.check || record.now.check?.hold !== 'low-power') {
        return;
      }
      const { phase } = record.now;
      const isElsewhere = isWorking(phase) || phase === 'stopped';
      if (!isElsewhere && phase !== 'ready' && record.check.hasLeft()) {
        void carryOn(record, 'matching');
      } else if (!isElsewhere) {
        record.check.powerIsBack();
        void readOwed(record, ports);
      }
    });
  }

  async function start(open: OpenPicked, options: StartOptions = {}): Promise<StartOutcome> {
    const archive = ports.library();
    if (!archive) {
      return 'unavailable';
    }
    if (live && isWorking(live.now.phase)) {
      return 'busy';
    }
    listen();
    const id = ports.newId();
    const record = new RunRecord(archive, { id, startedAt: Date.now() }, options, onChangeOf(id));
    // Backing out of the picker leaves the last run as it was.
    const before = live;
    before?.forgetTap();
    const putBack = () => {
      if (closePicking === putBack) {
        closePicking = null;
      }
      record.retire();
      if (live === record) {
        put(before?.archive.current() ? before : null);
      }
      if (isResumeOwed && !live) {
        void resume();
      }
    };
    closePicking = putBack;
    put(record);
    try {
      const outcome = await bringPicked(record, open, ports.roomLeft, {
        ...endsOf(record),
        onTaken: () => {
          isResumeOwed = false;
          dropBehind();
          before?.retire();
        },
      });
      if (outcome === false) {
        putBack();
        return 'busy';
      }
      if (outcome === 'dismissed') {
        if (!record.now.picked) {
          putBack();
          return 'dismissed';
        }
        if (record.now.phase === 'stopped') {
          return 'dismissed';
        }
        // All of them were left out.
        void carryOn(record);
      }
      return 'started';
    } catch (failure) {
      if (!record.now.picked) {
        // No picker, or no room for more links. Whoever asked for it says so.
        putBack();
        throw failure;
      }
      dropBehind();
      before?.retire();
      record.enter('failed');
      return 'started';
    }
  }

  /** Keeps what is in. */
  function stop() {
    if (!live || ['ready', 'failed', 'stopped'].includes(live.now.phase)) {
      return;
    }
    const record = live;
    const { phase } = record.now;
    if (phase !== 'picking') {
      halt(record);
    }
    if (record.importing) {
      stopOwnImport(record.importing);
    }
    if (phase === 'picking') {
      // The phone can take a while to close its picker, and nobody waits for that.
      closePicking?.();
    }
  }

  async function resumeStored(archive: Archive): Promise<ResumeOutcome> {
    const stored = await new RunJournal(archive).read();
    left = { archive, stopped: stored?.phase === 'stopped' || stored?.hasStoppedCheck ? stored.id : null };
    tellListeners(listeners);
    if (!stored || !canResume(stored, Date.now())) {
      if (stored?.preset) {
        // It is over, and the app can have ended before the climb was on everything that came in.
        await writePreset(
          archive,
          [...idsOf(stored.videos, 'landed'), ...idsOf(stored.videos, 'repeat')],
          stored.preset,
        );
      }
      return 'nothing';
    }
    const isDone = stored.phase === 'ready';
    if (
      isDone &&
      (behind || !ports.check || stored.preset || stored.hasStoppedCheck || !(await hasUnchecked(archive, stored.id)))
    ) {
      return 'nothing';
    }
    // Half a copy can take the room that the next one needs. No job of an app that is running is named here.
    await ports.releaseJobs(stored.jobs);
    const access = await ports.access().catch(() => null);
    const filings = await readFilings(archive, stored.id);
    if (!archive.current()) {
      return 'nothing';
    }
    if (live || isImportBusy()) {
      // Backing out of the picker brings this one back. Once something is chosen there, that takes its place.
      isResumeOwed = !live?.now.picked;
      return 'busy';
    }
    // Only one of them has the check.
    dropBehind();
    const { reopen } = ports;
    // With a limited selection, the phone says for each of them whether it is still in there.
    const mayReload = reopen !== null && (access === 'all' || access === 'limited');
    const { videos, reload, held } = planResume(stored, mayReload);
    const from = { videos, canGiveAccess: access !== 'all', filings };
    const record = RunRecord.from(archive, stored, from, onChangeOf(stored.id));
    if (stored.sessionId !== null) {
      idsOf(videos, 'landed').forEach((clipId) => bringInto(stored.sessionId ?? '', clipId));
    }
    if (isDone) {
      behind = record;
      void checkFiled(record, ports);
      return 'nothing';
    }
    put(record);
    const reopened = (places: readonly number[]) => async () => {
      const assetIds = places.flatMap((place) => videos[place].assetId ?? []);
      return reopen ? reopen(archive, assetIds) : null;
    };
    if (held.length) {
      record.hold({ places: held, bytes: null, open: reopened(held), release: nothingOpen });
    }
    const again = { places: reload, open: reopened(reload), release: nothingOpen };
    if (reload.length && (await bringCopies(record, again, endsOf(record)))) {
      return 'resumed';
    }
    void carryOn(record);
    return 'resumed';
  }

  /** Tries what failed again, or takes up what the last launch left. */
  async function resume(): Promise<ResumeOutcome> {
    listen();
    if (live) {
      if (isWorking(live.now.phase)) {
        isResumeOwed ||= !live.now.picked;
        return 'busy';
      }
      return live.importing && retryOwnImport(live.importing) ? 'resumed' : 'nothing';
    }
    const archive = ports.library();
    if (!archive) {
      return 'nothing';
    }
    isResumeOwed = true;
    if (!ports.isInFront()) {
      return 'later';
    }
    if (isImportBusy()) {
      return 'busy';
    }
    isResumeOwed = false;
    resuming ??= resumeStored(archive)
      .catch(() => 'nothing' as const)
      .finally(() => {
        resuming = null;
      });
    return resuming;
  }

  async function answer(reply: PipelineAnswer): Promise<void> {
    const record = live;
    if (!record?.archive.current() || !record.now.questions.some(({ about }) => about === reply.about)) {
      return;
    }
    record.tapped();
    if (reply.about === 'mobile-data') {
      record.isDataRefused = reply.answer === 'wait';
      record.answered('mobile-data');
      if (reply.answer === 'use-data') {
        record.cloud?.allowData();
      }
    } else if (reply.about === 'copies') {
      const held = record.takeHeld(reply.answer === 'copy' ? 'unlanded' : 'left-out');
      if (held && reply.answer === 'copy') {
        if (!(await bringCopies(record, held, endsOf(record)))) {
          await carryOn(record);
        }
        return;
      }
    } else if (reply.answer === 'leave' || !ports.giveAccess) {
      record.goWithoutAccess();
    } else {
      const chosen = await ports.giveAccess();
      if (chosen.length) {
        record.tapped();
      }
      const saved = chosen.length ? await record.archive.links.add(chosen) : [];
      const added = saved.flatMap((one) => one ?? []);
      const { sessionId } = record.now;
      if (!record.archive.current()) {
        return;
      }
      if (sessionId !== null) {
        // They are in, also when the run was stopped meanwhile.
        added.forEach(({ id, isRepeat }) => !isRepeat && bringInto(sessionId, id));
      }
      if (live !== record || record.isRetired) {
        // The run is over, but these came in for its climb all the same.
        const { preset } = record.now;
        if (preset) {
          await writePreset(
            record.archive,
            added.map(({ id }) => id),
            preset,
          );
        }
        return;
      }
      record.addLinked(added);
    }
    if (isWorking(record.now.phase)) {
      // What works on it began without this. It isn't overtaken, because it can be a long way on.
      record.isPassOwed = true;
    } else {
      await carryOn(record);
    }
  }

  const undoing = createUndo({
    // Whatever the flag says by now: what was filed while it was on can still be taken back.
    library: ports.library,
    isPosting: ports.isPosting,
    onUndone: (ids) => {
      if (live) {
        live.tookBack(ids);
      } else {
        // The app was closed since. The run comes back for the questions about them.
        void resume();
      }
    },
  });

  return {
    ...undoing,
    /** What they answered, skipped or left out so far. The questions go on from there, also after a restart. */
    pass: () => (live?.archive.current() ? live.pass : null),
    /** The pass of the questions, after every answer: a video they skipped or left out is not filed. */
    setPass: (pass: CheckPass) => {
      if (live) {
        live.setPass(pass);
        void catchUp(live, ports);
      }
    },
    /**
     * An answer about these is being taken back, so none of them is filed by it any more. `setPass` comes after that, and
     * has the run look at them anew.
     */
    unsettle: (ids: ReadonlySet<string>) => {
      const match = live?.now.match;
      if (live && match) {
        const sure = new Set([...match.sure].filter((id) => !ids.has(id)));
        const back = [...match.sure].filter((id) => ids.has(id));
        live.show({ match: { ...match, sure, needLook: new Set([...match.needLook, ...back]) } });
      }
    },
    start,
    stop,
    resume,
    answer,
    /** What an import goes through on this phone. */
    phases: phasesOf(ports.check !== null),
    /** The climber looks at this video now, so the check reads it after the others. */
    opened: (clipId: string) => live?.check?.putLast(clipId),
    snapshot,
    /** The copies that this run started last. Never those of the review or of another run. */
    copies: () => {
      const job = importJob();
      return snapshot() && job?.owner && job.owner === live?.importing ? job : null;
    },
    /**
     * The last import, when the climber stopped it or its check, also before a restart. Null when they did not, and
     * undefined until the journal of this account was read.
     */
    stoppedRun: (): string | null | undefined => {
      if (live?.archive.current()) {
        return live.now.phase === 'stopped' || live.hasStoppedCheck ? live.now.id : null;
      }
      return left?.archive.current() ? left.stopped : undefined;
    },
    checkHold,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
export type ImportPipeline = ReturnType<typeof createImportPipeline>;
