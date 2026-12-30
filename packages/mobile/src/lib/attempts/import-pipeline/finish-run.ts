import { bridgeFor } from './bridge';
import { CloudWatch } from './cloud-watch';
import { matchRun } from './match-run';
import type { PipelinePorts } from './ports';
import { writePreset } from './preset-write';
import type { RunRecord } from './run-record';
import { SendCheck } from './send-check';
import { idsOf, isWorking, unmatched, type ClimbPreset, type PipelineQuestion, type RunMatch } from './state';

/** Something changed about a run that had ended, so it can end another way now. */
function endAgain(record: RunRecord) {
  const { phase } = record.now;
  if (!isWorking(phase) && phase !== 'checking' && phase !== 'stopped') {
    record.end();
  }
}

/** Says how the fetching goes, and asks about mobile data for as long as that is what holds it up. */
function showCloud(record: RunRecord, cloud: CloudWatch) {
  record.count('fetching-cloud', cloud.count());
  const held = record.isDataRefused ? 0 : cloud.heldForData();
  const { questions, phase } = record.now;
  const asked = questions.find(({ about }) => about === 'mobile-data')?.count ?? 0;
  // The question can only be put once the others have moved.
  if (phase === 'fetching-cloud' || held === asked) {
    return;
  }
  const others = questions.filter(({ about }) => about !== 'mobile-data');
  const question: PipelineQuestion[] = held ? [{ about: 'mobile-data', count: held }] : [];
  record.show({ questions: [...others, ...question] });
  endAgain(record);
}

async function fetchFromCloud(
  record: RunRecord,
  ports: PipelinePorts,
  { landed, isOurs }: { landed: ReadonlySet<string>; isOurs: () => boolean },
) {
  const clips = await record.archive.reviewClips();
  if (!isOurs()) {
    return;
  }
  const linked = clips.flatMap(({ id, link, missing }) => (link && !missing && landed.has(id) ? [id] : []));
  if (!linked.length) {
    return;
  }
  const cloud = (record.cloud ??= new CloudWatch(ports.cloud(record.archive), record.now.id, () => {
    if (record.cloud) {
      showCloud(record, record.cloud);
    }
  }));
  record.enter('fetching-cloud');
  await cloud.fetch(linked);
}

/** The climb is known, so nothing is matched. */
async function matchPreset(record: RunRecord, ids: ReadonlySet<string>, preset: ClimbPreset) {
  const { written, sure, needLook } = await writePreset(record.archive, ids, preset);
  record.markPreset(written);
  return unmatched({ isLogbookKnown: true, sure, needLook });
}

/** What was found about these videos before, with this match. Null when it can't be read: then nothing is checked. */
async function lookAtSends(record: RunRecord, ports: PipelinePorts, landed: ReadonlySet<string>, match: RunMatch) {
  if (!ports.check) {
    return null;
  }
  const takeTap = () => record.takeTap();
  const check = (record.check ??= new SendCheck(record.archive, ports.check, ports, takeTap, () => {
    if (!record.isRetired) {
      record.show({
        check: check.now(),
        match: check.match(),
        progress: { ...record.now.progress, checking: check.count() },
      });
      endAgain(record);
    }
  }));
  await check.look(landed, match);
  return check;
}

/** `match` was made without something that is here by now. */
export function canKnowMore({ archive, now }: RunRecord, ports: PipelinePorts) {
  const { isReduced, isOffline } = now;
  const isHere = (!isReduced || bridgeFor(archive) !== null) && (!isOffline || !ports.match.isOffline());
  return (isReduced || isOffline) && isHere;
}

/** What a run does once nothing is copied any more. Called again whenever more came in or can be known. */
export async function finishRun(record: RunRecord, ports: PipelinePorts, from: 'cloud' | 'matching') {
  if (record.isRetired) {
    return;
  }
  const isOurs = record.takeTurn();
  record.isPassOwed = false;
  const { archive } = record;
  const landed = new Set(idsOf(record.now.videos, 'landed'));
  // They picked a repeat for that climb too. One that is filed already is not in review, and stays as it is.
  const toSort = new Set([...landed, ...(record.now.preset ? idsOf(record.now.videos, 'repeat') : [])]);
  let check: SendCheck | null = null;
  try {
    if (landed.size && from === 'cloud') {
      await fetchFromCloud(record, ports, { landed, isOurs });
    }
    if (!isOurs()) {
      return;
    }
    if (toSort.size) {
      record.enter('matching');
      record.count('matching', { done: 0, total: toSort.size });
      const { session, now } = record;
      // Each got the climb as it came in. This answers what is sure, and writes it where that had failed.
      const found = now.preset
        ? { match: await matchPreset(record, toSort, now.preset), isReduced: false, isOffline: false }
        : await matchRun({ archive, ports: ports.match, ids: landed, session, isWanted: isOurs });
      if (!isOurs() || !found) {
        return;
      }
      check = now.preset ? null : await lookAtSends(record, ports, landed, found.match).catch(() => null);
      if (!isOurs()) {
        return;
      }
      // Never without what is known about them already: whoever hears that a video is sure may file it.
      record.show(check ? { ...found, match: check.match(), check: check.now() } : found);
      record.count('matching', { done: toSort.size, total: toSort.size });
      if (check) {
        record.count('checking', check.count());
      }
    }
  } catch {
    if (!isOurs()) {
      return;
    }
    // The videos are in the library all the same, and wait there for a climb.
    const match = unmatched({ isLogbookKnown: true, sure: new Set(), needLook: landed });
    record.show({ match, isReduced: false, isOffline: false });
  }
  if (record.isPassOwed) {
    // Before it ends, so that nobody takes it for done.
    void finishRun(record, ports, 'cloud');
    return;
  }
  if (record.cloud) {
    showCloud(record, record.cloud);
  }
  if (check?.hasLeft()) {
    record.enter('checking');
    await check.follow();
    if (!isOurs()) {
      return;
    }
  }
  record.end();
  if (landed.size && canKnowMore(record, ports)) {
    // What was missing came while this was being matched without it.
    void finishRun(record, ports, 'matching');
  }
}
