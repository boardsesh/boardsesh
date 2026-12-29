import { retryImport, stopImport } from '../import-job';
import { canRetry, importJob } from '../import-job-state';
import type { Archive } from '../archive';
import { bringInto } from '../review-session';
import { subscribeBridge } from './bridge';
import { bringAgain, bringPicked } from './bring-in';
import { finishRun } from './finish-run';
import { RunJournal } from './journal';
import type { PipelinePorts } from './ports';
import { canResume, planResume } from './resume-plan';
import { RunRecord } from './run-record';
import { idsOf, isWorking, type ImportRun, type OpenPicked, type PipelineAnswer, type StartOptions } from './state';

/** `unavailable`: nobody is signed in, or this phone keeps no videos. */
export type StartOutcome = 'started' | 'dismissed' | 'busy' | 'unavailable' | 'off';
export type ResumeOutcome = 'resumed' | 'nothing' | 'busy' | 'off' /** Once the app is in front. */ | 'later';

/** One import at a time, outside React. It goes on whatever screen the climber is on, as long as the app runs. */
export function createImportPipeline(ports: PipelinePorts) {
  const listeners = new Set<() => void>();
  let live: RunRecord | null = null;
  let isListening = false;
  let resumesInFront = false;
  let resuming: Promise<ResumeOutcome> | null = null;

  const tell = () => listeners.forEach((listener) => listener());
  const snapshot = (): ImportRun | null => (live?.archive.current() ? live.now : null);
  const put = (record: RunRecord | null) => {
    live = record;
    tell();
  };
  const onChangeOf = (id: string) => () => {
    if (live?.now.id === id) {
      tell();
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
    record.enter('stopped', { questions: [], waitingFor: null });
  }

  /** Whatever it waited for can be here now. */
  const lookAgain = () => {
    if (!live) {
      return;
    }
    if (!live.archive.current()) {
      // Another login never sees it, not even that it was there. `ArchiveRuntime` drops its journal.
      live.retire();
      put(null);
    } else if (live.now.waitingFor === 'logbook') {
      void carryOn(live, 'matching');
    }
  };
  function listen() {
    if (isListening) {
      return;
    }
    isListening = true;
    ports.subscribeLibrary(lookAgain);
    ports.subscribeNetwork(lookAgain);
    ports.subscribeFront(() => {
      if (resumesInFront) {
        void resume();
      } else {
        lookAgain();
      }
    });
    subscribeBridge(() => {
      const isDone = live?.now.phase === 'ready' || live?.now.phase === 'needs-look';
      if (live?.isReduced && isDone) {
        void carryOn(live, 'matching');
      } else {
        lookAgain();
      }
    });
  }

  async function start(open: OpenPicked, options: StartOptions = {}): Promise<StartOutcome> {
    if (!ports.isOn()) {
      return 'off';
    }
    const archive = ports.library();
    if (!archive) {
      return 'unavailable';
    }
    if (live && isWorking(live.now.phase)) {
      return 'busy';
    }
    listen();
    resumesInFront = false;
    const id = ports.newId();
    const record = new RunRecord(archive, { id, startedAt: Date.now() }, options, onChangeOf(id));
    // Backing out of the picker leaves the last run as it was.
    const before = live;
    const putBack = () => {
      record.retire();
      if (live === record) {
        put(before?.archive.current() ? before : null);
      }
    };
    put(record);
    try {
      const outcome = await bringPicked(record, open, ports.roomLeft, {
        ...endsOf(record),
        onTaken: () => before?.retire(),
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
    const isBringing = record.leaveCopies !== null || phase === 'picking' || phase === 'linking';
    if (phase === 'picking') {
      // `start` puts back what was there before.
      record.retire();
    } else {
      halt(record);
    }
    if (isBringing) {
      stopImport();
    }
  }

  async function resumeStored(archive: Archive): Promise<ResumeOutcome> {
    const journal = new RunJournal(archive);
    const stored = await journal.read();
    if (!stored || !canResume(stored, Date.now())) {
      return 'nothing';
    }
    const clips = await archive.reviewClips();
    const { reopen } = ports;
    const mayReload = reopen !== null && (await ports.access().catch(() => null)) === 'all';
    if (live || !archive.current()) {
      // They started another one meanwhile, or they are gone.
      return 'nothing';
    }
    const { videos, reload } = planResume(stored, clips, mayReload);
    const record = RunRecord.from(archive, stored, videos, onChangeOf(stored.id));
    if (stored.sessionId !== null) {
      idsOf(videos, 'landed').forEach((clipId) => bringInto(stored.sessionId ?? '', clipId));
    }
    put(record);
    if (reload.length && reopen) {
      record.enter('copying');
      if (await bringAgain(record, reload, (assetIds) => reopen(archive, assetIds), endsOf(record))) {
        return 'resumed';
      }
    }
    void carryOn(record);
    return 'resumed';
  }

  /** Tries what failed again, or takes up what the last launch left. */
  async function resume(): Promise<ResumeOutcome> {
    if (!ports.isOn()) {
      return 'off';
    }
    listen();
    if (live) {
      if (isWorking(live.now.phase)) {
        return 'busy';
      }
      if (live.leaveCopies && importJob()?.slots.some(canRetry)) {
        retryImport();
        return 'resumed';
      }
      return 'nothing';
    }
    const archive = ports.library();
    if (!archive) {
      return 'nothing';
    }
    if (!ports.isInFront()) {
      resumesInFront = true;
      return 'later';
    }
    resumesInFront = false;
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
    const without = () => record.now.questions.filter(({ about }) => about !== reply.about);
    if (reply.about === 'mobile-data') {
      record.isDataRefused = reply.answer === 'wait';
      record.show({ questions: without() });
      if (reply.answer === 'use-data') {
        record.cloud?.allowData();
      }
    } else if (reply.answer === 'leave' || !ports.giveAccess) {
      record.show({ questions: without() });
    } else {
      const chosen = await ports.giveAccess();
      const saved = chosen.length ? await record.archive.links.add(chosen) : [];
      if (live !== record || !record.archive.current()) {
        return;
      }
      record.addLinked(saved.flatMap((one) => one ?? []));
    }
    if (!isWorking(record.now.phase)) {
      await carryOn(record);
    }
  }

  return {
    start,
    stop,
    resume,
    answer,
    snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
export type ImportPipeline = ReturnType<typeof createImportPipeline>;
