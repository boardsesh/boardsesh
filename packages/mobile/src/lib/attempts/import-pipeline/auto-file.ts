import { notifyArchive } from '../changes';
import { isClimbers } from '../filed-by';
import { acceptedReadings, type ReadClip } from '../review-groups';
import { bridgeFor } from './bridge';
import { fileVideo } from './filings';
import { whoDecided, type Judged } from './judge';
import type { PipelinePorts } from './ports';
import type { RunRecord } from './run-record';
import { idsOf } from './state';

const nothingDeleted: ReadonlySet<string> = new Set();

/** The logbook was read in full, the run was not stopped, and the account is still there. */
function mayFile({ archive, judge, isRetired }: RunRecord) {
  return !isRetired && archive.current() && judge !== null && (!judge.usesLogbook || bridgeFor(archive) !== null);
}

/** Exactly what Save would file for it, and why. Null when it doesn't say which log it goes by. */
function sureVideo(reading: ReadClip, { context }: Judged) {
  const { clip, project } = reading;
  const save = acceptedReadings([reading]).get(clip.id);
  const by = whoDecided(reading, context);
  const loggedAt = (project?.tickUuid && context.logs.get(project.tickUuid)?.at) || null;
  return save && (loggedAt !== null || isClimbers(by)) ? { clip, save, by, loggedAt } : null;
}

/** Goes once through what is sure now, one small transaction per video. */
async function fileOnce(record: RunRecord, ports: PipelinePorts) {
  const { archive, judge } = record;
  if (!judge) {
    return;
  }
  const clips = await archive.reviewClips();
  const filed = await archive.filedOutcomes();
  if (!mayFile(record) || record.judge !== judge) {
    return;
  }
  const deletedTicks = bridgeFor(archive)?.deletedTicks ?? nothingDeleted;
  const { pass } = record;
  const judged = judge.look(clips, { ...ports.sendCheck.read(archive, clips), pass, filed, deletedTicks });
  const landed = new Set(idsOf(record.now.videos, 'landed'));
  const mine = clips.filter(({ id }) => landed.has(id)).map(({ id }) => id);
  const sure = new Map(
    judged.sure.flatMap((reading) => (landed.has(reading.clip.id) ? [[reading.clip.id, reading]] : [])),
  );
  const beingRead = new Set<string>();
  const show = () => record.judged(judged, { mine, sure: new Set(sure.keys()), beingRead: beingRead.size });
  show();
  let hasFiled = false;
  try {
    for (const [id, reading] of sure) {
      // Asked again when its turn comes. The check or the climber can be quicker.
      const isWanted = () => mayFile(record) && record.judge === judge && record.pass === pass;
      if (!isWanted()) {
        break;
      }
      const video = sureVideo(reading, judged);
      try {
        if (video && (await fileVideo(archive, record.now.id, video, () => isWanted() && !ports.isBeingRead(id)))) {
          record.filed(id, video.by);
          hasFiled = true;
        } else if (video && ports.isBeingRead(id)) {
          beingRead.add(id);
        } else if (!video) {
          sure.delete(id);
        }
      } catch {
        // It changed since, or its file is out of reach. The others still go.
        sure.delete(id);
      }
    }
  } finally {
    if (hasFiled) {
      // Once for all of them: every list in the app reads itself again.
      notifyArchive();
      archive.sync?.schedule();
    }
  }
  if (mayFile(record) && record.judge === judge) {
    show();
  }
}

async function fileAll(record: RunRecord, ports: PipelinePorts) {
  // So that `filing` is set before any of this can end.
  await Promise.resolve();
  try {
    while (record.isFilingOwed && mayFile(record)) {
      record.isFilingOwed = false;
      await fileOnce(record, ports);
    }
  } finally {
    record.filing = null;
  }
}

/**
 * Files what is sure by now, and only ever adds. Called again whenever something can have become sure. Never twice at
 * a time: a call that comes meanwhile has it look once more.
 */
export function fileSure(record: RunRecord, ports: PipelinePorts): Promise<void> {
  record.isFilingOwed = true;
  record.filing ??= fileAll(record, ports);
  return record.filing;
}
