import { notifyArchive } from '../changes';
import { editReview, type ReviewClip } from '../review';
import { fileSure } from './auto-file';
import { bridgeFor } from './bridge';
import { CloudWatch } from './cloud-watch';
import { climbersWord } from './judge';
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

type Answers = { project: string | null; outcome: ReviewClip['outcome'] };

/**
 * The climb is known, so it goes on the videos the way a tap in the review would put it there. Only on the ones that
 * this run brought in, and a climb or a label that somebody gave one of them since stays.
 */
async function applyPreset(record: RunRecord, landed: ReadonlySet<string>, { climb, outcome }: ClimbPreset) {
  const { archive } = record;
  const { db } = archive.catalog;
  const written = new Set<string>();
  await archive.run(async () => {
    await archive.transaction(async () => {
      for (const id of landed) {
        const answers = await db.getFirstAsync<Answers>(
          "SELECT project,outcome FROM review WHERE id=? AND state IN ('ready','missing')",
          [id],
        );
        if (answers && answers.project === null) {
          await editReview(db, id, { project: climb, outcome: answers.outcome ?? outcome });
          written.add(id);
        }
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
}

/** What a run does once nothing is copied any more. Called again whenever more came in or can be known. */
export async function finishRun(record: RunRecord, ports: PipelinePorts, from: 'cloud' | 'matching') {
  const isOurs = record.takeTurn();
  const { archive } = record;
  const landed = new Set(idsOf(record.now.videos, 'landed'));
  try {
    if (landed.size && from === 'cloud') {
      await fetchFromCloud(record, ports, landed);
    }
    if (!isOurs()) {
      return;
    }
    if (landed.size) {
      record.enter('matching');
      record.count('matching', { done: 0, total: landed.size });
      const { session, now } = record;
      // Nothing is filed by what was known before.
      record.judge = null;
      const inReview = new Set([...landed].filter((id) => !record.isFiled(id)));
      if (now.preset) {
        await applyPreset(record, landed, now.preset);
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
      record.count('matching', { done: landed.size, total: landed.size });
    }
  } catch {
    if (!isOurs()) {
      return;
    }
    // The videos are in the library all the same, and wait there for a climb.
    const needLook = new Set([...landed].filter((id) => !record.isFiled(id)));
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
