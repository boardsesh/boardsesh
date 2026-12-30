import { notifyArchive } from '../changes';
import { isClimbers } from '../filed-by';
import { acceptedReadings } from '../review-groups';
import { onlyIfShown } from '../shown-trims';
import { trimToFile, withoutTrim, withTrim } from '../trim-to-file';
import { bridgeFor } from './bridge';
import { fileVideo, type SureVideo } from './filings';
import { whoDecided } from './judge';
import { matchRun } from './match-run';
import type { PipelinePorts } from './ports';
import type { RunRecord } from './run-record';
import { idsOf, isWorking } from './state';
import { rejudge, relook } from './verdict';

/** Online, and with the app's providers there. */
const canReadLogbook = ({ archive }: RunRecord, ports: PipelinePorts) =>
  bridgeFor(archive) !== null && !ports.match.isOffline();

/** The logbook is still within reach, the run was not stopped, and the account is still the same. */
function mayFile(record: RunRecord, ports: PipelinePorts) {
  const { archive, judge, isRetired } = record;
  return !isRetired && archive.current() && judge !== null && (!judge.usesLogbook || canReadLogbook(record, ports));
}

/** Exactly what Save would file for it, with its cut, and why. Null when it doesn't say which log it goes by. */
function sureVideo({ verdict, archive }: RunRecord, id: string, { check }: PipelinePorts): SureVideo | null {
  const reading = verdict?.sure.find(({ clip }) => clip.id === id);
  const save = reading && acceptedReadings([reading]).get(id);
  if (!verdict || !save) {
    return null;
  }
  const { clip, project } = reading;
  const { context } = verdict;
  const by = whoDecided(reading, context);
  const loggedAt = (project?.tickUuid && context.logs.get(project.tickUuid)?.at) || null;
  if (loggedAt === null && !isClimbers(by)) {
    return null;
  }
  const scan = check?.scan.state();
  const said = scan?.archive === archive ? scan.readings.get(id) : undefined;
  // The card of a video that they label shows its cut before they say what it is, so it has to be right for both.
  const outcome = by.label === 'user' ? null : reading.outcome;
  const cut = trimToFile(clip, said, outcome, !!context.turns?.get(id)?.breaks.length);
  // The last page has Undo trim for what it lists (`listFiled`). What they answered in full isn't there, so that one
  // only gets the cut that its card showed.
  const trim = isClimbers(by) ? onlyIfShown(archive, id, cut) : cut;
  return { clip, save: withTrim(save, clip, trim), by, loggedAt };
}

/** With its cut, or all of it when nobody can say now that the cut is still about this video. */
async function fileWithTrim(archive: RunRecord['archive'], run: string, video: SureVideo, mayFile: () => boolean) {
  try {
    return await fileVideo(archive, run, video, mayFile);
  } catch (failure) {
    if (!video.save.trim) {
      throw failure;
    }
    return fileVideo(archive, run, { ...video, save: withoutTrim(video.save) }, mayFile);
  }
}

/**
 * Files what is sure, one small transaction per video, and only ever adds. Only right after the logbook was read in
 * full for it (`record.judge`): `catchUp` is for every other moment.
 */
export async function fileSure(record: RunRecord, ports: PipelinePorts, isOurs: () => boolean) {
  const { archive } = record;
  let hasFiled = false;
  try {
    for (const id of record.toFile()) {
      // Asked again when its turn comes. The check or the climber can be quicker.
      const isWanted = () => isOurs() && mayFile(record, ports) && record.canFile(id);
      if (!isWanted()) {
        continue;
      }
      const video = sureVideo(record, id, ports);
      const clip = record.basis?.clips.find((one) => one.id === id);
      try {
        if (video && (await fileWithTrim(archive, record.now.id, video, isWanted))) {
          record.filed(video);
          hasFiled = true;
        } else if (!video && clip) {
          record.filings.cannotFile(clip);
        }
      } catch {
        // It changed since, or its file is out of reach. The others still go.
        if (clip) {
          record.filings.cannotFile(clip);
        }
      }
    }
  } finally {
    if (hasFiled) {
      // Once for all of them: every list in the app reads itself again.
      notifyArchive();
      archive.sync?.schedule();
    }
  }
  if (isOurs() && record.judge) {
    rejudge(record);
  }
}

/**
 * The logbook as it is now. False when this work was overtaken. One that could not be read in full takes the place of
 * the one from before, because nothing may be filed by that. `isExtra`: nothing is, so that one stays, and it is false.
 */
export async function matchAgain(
  record: RunRecord,
  ports: PipelinePorts,
  isOurs: () => boolean,
  { isExtra = false } = {},
): Promise<boolean> {
  const { archive, session } = record;
  const landed = idsOf(record.now.videos, 'landed');
  const ids = new Set(landed.filter((id) => !record.isFiled(id)));
  const found = await matchRun({ archive, ports: ports.match, ids, session, isWanted: isOurs });
  if (!found || !isOurs()) {
    return false;
  }
  const { judge, match, isReduced, isOffline } = found;
  if (isExtra && !judge) {
    return false;
  }
  if (judge) {
    record.isLogbookOld = false;
  }
  record.judge = judge;
  record.show({ isReduced, isOffline, ...(match && { match }) });
  return true;
}

/**
 * Something was read, answered or changed after the match, so a video can be sure now. The logbook can be another one
 * too, so it is read again before anything is filed, and only what is still sure then goes.
 */
async function lookOnce(record: RunRecord, ports: PipelinePorts) {
  const isOurs = record.shareTurn();
  // A run at work gets to it by itself.
  if (record.isRetired || isWorking(record.now.phase) || !(await relook(record, isOurs))) {
    return;
  }
  if (!ports.isOn()) {
    return;
  }
  const isExtra = !record.toFile().length;
  if (isExtra && !(record.isLogbookOld && !record.now.preset && canReadLogbook(record, ports))) {
    return;
  }
  const isRead = !isExtra && !record.judge?.usesLogbook;
  if (!isRead && !((await matchAgain(record, ports, isOurs, { isExtra })) && (await relook(record, isOurs)))) {
    return;
  }
  await fileSure(record, ports, isOurs);
}

async function lookUntilDone(record: RunRecord, ports: PipelinePorts) {
  // So that `filing` is set before any of this can end.
  await Promise.resolve();
  try {
    while (record.isFilingOwed) {
      record.isFilingOwed = false;
      // What can't be read now is still there at the next change.
      await lookOnce(record, ports).catch(() => {});
    }
  } finally {
    record.filing = null;
  }
  record.endIfDone();
  void readOwed(record, ports);
}

/**
 * What was filed without a check gets one as soon as it can. The label stays, and a reading that speaks against it
 * marks the video. It is quiet work: the run stays where it is, and only `check` and `filing` tell of it.
 */
export async function readOwed(record: RunRecord, ports: PipelinePorts) {
  const { check } = record;
  const { phase } = record.now;
  const isOver = !isWorking(phase) && phase !== 'checking' && phase !== 'stopped' && !record.isRetired;
  if (!check || !isOver || !ports.isOn() || !check.owes(new Set(record.filings.filedIds()))) {
    return;
  }
  const isOurs = record.shareTurn();
  await check.follow({ isQuiet: true });
  if (isOurs()) {
    void catchUp(record, ports);
  }
}

/**
 * The one way to look again at a run whose work is done, whatever changed: an answer, a video that left the review, a
 * reading, the logbook, the signal. Files what is sure by now and says where the run stands. Never twice at a time: a
 * call that comes meanwhile has it look once more.
 */
export function catchUp(record: RunRecord, ports: PipelinePorts): Promise<void> {
  record.isFilingOwed = true;
  record.filing ??= lookUntilDone(record, ports);
  return record.filing;
}
