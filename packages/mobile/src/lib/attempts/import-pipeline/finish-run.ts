import { fileSure } from './auto-file';
import { bridgeFor } from './bridge';
import { CloudWatch } from './cloud-watch';
import { climbersWord } from './judge';
import { matchRun } from './match-run';
import type { PipelinePorts } from './ports';
import { writePreset } from './preset-write';
import type { RunRecord } from './run-record';
import { idsOf, idsToSort, isWorking, unmatched, type PipelineQuestion } from './state';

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
  if (!isWorking(phase) && phase !== 'stopped') {
    record.end();
  }
}

async function fetchFromCloud(record: RunRecord, ports: PipelinePorts, landed: ReadonlySet<string>) {
  const { archive } = record;
  // What this run filed already is still to be fetched.
  const saved = await archive.run(() => archive.catalog.byIds([...landed].filter((id) => record.isFiled(id))));
  const clips = [
    ...(await archive.reviewClips()),
    ...saved.map(({ id, link }) => ({ id, link, missing: link !== 'here' })),
  ];
  const linked = clips.flatMap(({ id, link, missing }) => (link && !missing && landed.has(id) ? [id] : []));
  if (!linked.length) {
    return;
  }
  const cloud = (record.cloud ??= new CloudWatch(ports.cloud(archive), record.now.id, () => {
    if (record.cloud) {
      showCloud(record, record.cloud);
    }
  }));
  record.enter('fetching-cloud');
  await cloud.fetch(linked);
}

/** What a run does once nothing is copied any more. Called again whenever more came in or can be known. */
export async function finishRun(record: RunRecord, ports: PipelinePorts, from: 'cloud' | 'matching') {
  const isOurs = record.takeTurn();
  const { archive } = record;
  const landed = new Set(idsOf(record.now.videos, 'landed'));
  const toSort = new Set(idsToSort(record.now));
  try {
    if (landed.size && from === 'cloud') {
      await fetchFromCloud(record, ports, landed);
    }
    if (!isOurs()) {
      return;
    }
    if (toSort.size) {
      record.enter('matching');
      record.count('matching', { done: 0, total: toSort.size });
      const { session, now } = record;
      // Nothing is filed by what was known before.
      record.judge = null;
      const inReview = new Set([...toSort].filter((id) => !record.isFiled(id)));
      if (now.preset) {
        // Each got the climb as it came in. This writes it where that had failed.
        record.markPreset((await writePreset(archive, inReview, now.preset)).written);
      }
      const found = now.preset
        ? { judge: climbersWord, match: null, isReduced: false, isOffline: false }
        : await matchRun({ archive, ports: ports.match, ids: inReview, session, isWanted: isOurs });
      if (!isOurs() || !found) {
        return;
      }
      const { judge, match, isReduced, isOffline } = found;
      record.judge = judge;
      record.show({ isReduced, isOffline, ...(match && { match }) });
      if (judge) {
        await fileSure(record, ports);
      }
      if (!isOurs()) {
        return;
      }
      record.count('matching', { done: toSort.size, total: toSort.size });
    }
  } catch {
    if (!isOurs()) {
      return;
    }
    // The videos are in the library all the same, and wait there for a climb.
    // What they answer there still counts.
    record.judge ??= climbersWord;
    const needLook = new Set([...toSort].filter((id) => !record.isFiled(id)));
    const match = unmatched({ isLogbookKnown: true, sure: new Set(), needLook });
    record.show({ match, isReduced: false, isOffline: false });
  }
  if (record.cloud) {
    showCloud(record, record.cloud);
  }
  record.end();
  const { isReduced, isOffline } = record.now;
  const canBeKnown = (!isReduced || bridgeFor(archive) !== null) && (!isOffline || !ports.match.isOffline());
  if ((isReduced || isOffline) && landed.size && canBeKnown) {
    // What was missing came while this was being matched without it.
    void finishRun(record, ports, 'matching');
  }
}
