import type { CheckContext } from '../check-questions/types';
import type { FiledLog, ReviewClip } from '../review';
import { bridgeFor } from './bridge';
import { filedClips } from './filings';
import type { Judged } from './judge';
import { isOnClimb } from './preset-write';
import type { RunRecord } from './run-record';
import { idsOf } from './state';

/** What was read of the archive last, for whatever has to be worked out again between two reads. */
export type Basis = { clips: readonly ReviewClip[]; filed: ReadonlyMap<string, FiledLog> };

const nothingDeleted: ReadonlySet<string> = new Set();

/**
 * The videos of the run that wait in review. With a preset also those that were here before and wait for that climb,
 * because they were picked for it.
 */
export function inReview(record: RunRecord, clips: readonly ReviewClip[]) {
  const { videos, preset } = record.now;
  const landed = new Set(idsOf(videos, 'landed'));
  const repeats = new Set(preset ? idsOf(videos, 'repeat') : []);
  const isMine = ({ id, project }: ReviewClip) =>
    landed.has(id) || (preset !== null && repeats.has(id) && isOnClimb(project, preset));
  return clips.filter((clip) => isMine(clip) && !record.isFiled(clip.id));
}

/** Null without a judge, or without anything read yet. `found`: what the check of the endings says beside the logbook. */
function judgeNow(
  { archive, judge, basis, pass, turns }: RunRecord,
  found?: Pick<CheckContext, 'readScan' | 'playbackLengths'>,
): Judged | null {
  if (!judge || !basis) {
    return null;
  }
  const { clips, filed } = basis;
  const deletedTicks = bridgeFor(archive)?.deletedTicks ?? nothingDeleted;
  return judge.look(clips, { ...found, turns: turns?.found, pass, filed, deletedTicks });
}

/** Works out again what is sure, at once and from what is on hand. Shows it together with what the check says. */
export function rejudge(record: RunRecord) {
  const { check, basis, turns } = record;
  if (turns && record.now.turns !== turns.found) {
    record.show({ turns: turns.found });
  }
  const judged = judgeNow(record, basis ? check?.found(basis.clips) : undefined);
  const mine = basis ? inReview(record, basis.clips) : [];
  if (check) {
    const byLogbook = judgeNow(record);
    const sure = new Set(judged?.sure.map(({ clip }) => clip.id));
    const isWithdrawn = new Set(byLogbook?.sure.flatMap(({ clip }) => (sure.has(clip.id) ? [] : [clip.id])));
    const withdrawn = new Set(mine.flatMap(({ id }) => (isWithdrawn.has(id) ? [id] : [])));
    record.show({
      check: { ...check.now(), withdrawn },
      progress: { ...record.now.progress, checking: check.count() },
      ...(judged && record.judged(judged, mine)),
    });
    record.heardOfFiled({
      speaksAgainst: (clip, outcome) => check.speaksAgainst(clip, outcome),
      isDoneWith: (clip) => check.isDoneWith(clip),
    });
  } else if (judged) {
    record.show(record.judged(judged, mine));
  }
}

/** Reads the archive and works it out again. False once this work was overtaken. */
export async function relook(record: RunRecord, isOurs: () => boolean): Promise<boolean> {
  const { archive } = record;
  const clips = await archive.reviewClips();
  const filed = await archive.filedOutcomes();
  const saved = record.check ? await filedClips(archive, record.now.id) : [];
  const settled = await archive.run(() => archive.catalog.byIds(record.filings.doubted()));
  if (!isOurs() || record.isRetired) {
    return false;
  }
  record.basis = { clips, filed };
  record.filings.lookedUp(saved);
  record.turns?.bring(inReview(record, clips));
  record.filings.settle(new Set(settled.flatMap(({ id, filedBy }) => (filedBy?.label === 'user' ? [] : [id]))));
  const { match } = judgeNow(record) ?? record.now;
  record.check?.bring(inReview(record, clips), match?.outcomes, record.filings.toCheck());
  rejudge(record);
  return true;
}
