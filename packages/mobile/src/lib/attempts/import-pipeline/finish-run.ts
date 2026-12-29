import { notifyArchive } from '../changes';
import { editReview, type ReviewClip } from '../review';
import { bridgeFor } from './bridge';
import { CloudWatch } from './cloud-watch';
import { matchRun } from './match-run';
import type { PipelinePorts } from './ports';
import type { RunRecord } from './run-record';
import { idsOf, isWorking, unmatched, type ClimbPreset, type PipelineQuestion } from './state';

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
  const clips = await record.archive.reviewClips();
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

type Answers = { project: string | null; outcome: ReviewClip['outcome'] };

/**
 * The climb is known, so it goes on the videos the way a tap in the review would put it there. `ids` are the ones that
 * were picked for it: new ones, and ones that were here already and still wait in review. A climb or a label that
 * somebody gave one of them stays. A video is sure only with a result, which a preset without `outcome` never gives.
 */
async function applyPreset(record: RunRecord, ids: ReadonlySet<string>, { climb, outcome }: ClimbPreset) {
  const { archive } = record;
  const { db } = archive.catalog;
  const written = new Set<string>();
  const sure = new Set<string>();
  const needLook = new Set<string>();
  await archive.run(async () => {
    await archive.transaction(async () => {
      for (const id of ids) {
        const answers = await db.getFirstAsync<Answers>(
          "SELECT project,outcome FROM review WHERE id=? AND state IN ('ready','missing')",
          [id],
        );
        if (!answers) {
          continue;
        }
        const label = answers.outcome ?? (answers.project === null ? (outcome ?? null) : null);
        if (answers.project === null) {
          await editReview(db, id, { project: climb, outcome: label });
          written.add(id);
        }
        (label ? sure : needLook).add(id);
      }
    });
  });
  if (written.size) {
    notifyArchive();
    record.replaceVideos(
      record.now.videos.map((one) =>
        one.clipId !== null && written.has(one.clipId) ? { ...one, provenance: 'user' } : one,
      ),
    );
  }
  return unmatched({ isLogbookKnown: true, sure, needLook });
}

/** What a run does once nothing is copied any more. Called again whenever more came in or can be known. */
export async function finishRun(record: RunRecord, ports: PipelinePorts, from: 'cloud' | 'matching') {
  const isOurs = record.takeTurn();
  const { archive } = record;
  const landed = new Set(idsOf(record.now.videos, 'landed'));
  // They picked a repeat for that climb too. One that is filed already is not in review, and stays as it is.
  const toSort = new Set([...landed, ...(record.now.preset ? idsOf(record.now.videos, 'repeat') : [])]);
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
      const found = now.preset
        ? { match: await applyPreset(record, toSort, now.preset), isReduced: false, isOffline: false }
        : await matchRun({ archive, ports: ports.match, ids: landed, session, isWanted: isOurs });
      if (!isOurs() || !found) {
        return;
      }
      record.show(found);
      record.count('matching', { done: toSort.size, total: toSort.size });
    }
  } catch {
    if (!isOurs()) {
      return;
    }
    // The videos are in the library all the same, and wait there for a climb.
    const match = unmatched({ isLogbookKnown: true, sure: new Set(), needLook: landed });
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
