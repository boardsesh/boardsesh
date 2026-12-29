import { bridgeFor } from './bridge';
import { CloudWatch } from './cloud-watch';
import { matchRun } from './match-run';
import type { PipelinePorts } from './ports';
import type { RunRecord } from './run-record';
import { idsOf, isWorking, unmatched, type PipelineQuestion, type RunMatch } from './state';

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

/** The climb is known, so it goes on the videos the way a tap in the review would put it there. */
async function applyPreset(record: RunRecord, landed: ReadonlySet<string>): Promise<RunMatch | null> {
  const { archive, now } = record;
  if (!now.preset) {
    return null;
  }
  const { climb, outcome } = now.preset;
  const clips = (await archive.reviewClips()).filter(({ id }) => landed.has(id));
  const open = clips.flatMap(({ id, project }) => (project ? [] : [id]));
  if (open.length) {
    await archive.updateReview(open, { project: climb, outcome });
  }
  const written = new Set(open);
  record.replaceVideos(
    record.now.videos.map((one) =>
      one.clipId !== null && written.has(one.clipId) ? { ...one, provenance: 'user' } : one,
    ),
  );
  return unmatched({ isLogbookKnown: true, sure: new Set(clips.map(({ id }) => id)), needLook: new Set() });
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
      record.isReduced = !record.now.preset && bridgeFor(archive) === null;
      const { session, now } = record;
      const match = now.preset
        ? await applyPreset(record, landed)
        : await matchRun({ archive, ports: ports.match, ids: landed, session, isWanted: isOurs });
      if (!isOurs()) {
        return;
      }
      record.show({ match });
      record.count('matching', { done: landed.size, total: landed.size });
    }
  } catch {
    if (!isOurs()) {
      return;
    }
    // The videos are in the library all the same, and wait there for a climb.
    record.show({ match: unmatched({ isLogbookKnown: true, sure: new Set(), needLook: landed }) });
  }
  if (record.cloud) {
    showCloud(record, record.cloud);
  }
  record.end();
  if (record.isReduced && landed.size && bridgeFor(archive)) {
    // It came while this was being matched without it.
    void finishRun(record, ports, 'matching');
  }
}
