import type { JobDatabase } from '../../jobs/types';
import { holdGradePublication, opinionBaseline, RolloutError, sealOpinionHistory } from '../climb-opinion-rollout';
import { rebuildOpinionStats } from '../climb-stats/opinion-rebuild';
import { backfillClimbOpinions } from './backfill';
import { openLiveCheckpoint } from './live-checkpoint';
import { createLiveOpinionPace, type LiveOpinionPace } from './live-pace';

export type OpinionStage = 'hold' | 'backfill' | 'rebuild' | 'rollback';

export function opinionStage(input: string | undefined): OpinionStage {
  switch (input) {
    case 'hold':
    case 'backfill':
    case 'rebuild':
    case 'rollback':
      return input;
    default:
      throw new RolloutError('Unknown opinion rollout stage.');
  }
}

/** This command runs in a dedicated process. Service modes are confirmed separately by the operator. */
export async function runOpinionStage(
  db: JobDatabase,
  stage: OpinionStage,
  log: (message: string) => void,
  { revision, pace }: { revision: string; pace?: LiveOpinionPace } = { revision: 'local' },
) {
  if (stage === 'hold') {
    await holdGradePublication(db);
    log('Grade publication is on hold. History remains open during the writer transition.');
    return;
  }
  const marker = await opinionBaseline(db);
  const verified =
    marker?.metadata?.liveCutover === true &&
    marker.metadata.historyLoaded === true &&
    marker.metadata.historyVerified === true &&
    Boolean(marker.cutoff);

  if (stage === 'backfill') {
    if (verified) {
      log('Both history passes already completed.');
      return;
    }
    if (process.env.BOARDSESH_CLIMB_OPINIONS !== 'write') {
      throw new RolloutError('Backfill requires write mode.');
    }
    await sealOpinionHistory(db);
    const options = { apply: true, livePace: pace ?? createLiveOpinionPace(log) };
    if (marker?.metadata?.historyLoaded !== true) {
      log('History cutoff sealed. Applying history.');
      const throughUser = marker?.metadata?.throughUser;
      await backfillClimbOpinions(db, {
        ...options,
        afterUserId: typeof throughUser === 'string' ? throughUser : undefined,
      });
      options.livePace.check();
    }
    const replay = await openLiveCheckpoint(db, 'replay', revision);
    log(
      replay.after === undefined
        ? 'Replaying history from the beginning.'
        : 'Replaying history after the last clean batch.',
    );
    await backfillClimbOpinions(db, { ...options, replay });
    log('Replay found no further repairs. Verify sync and rehearse the stats comparison before enabling reads.');
    return;
  }

  if (!verified) {
    throw new RolloutError('Complete both history passes before changing public stats.');
  }
  if (process.env.BOARDSESH_CLIMB_OPINIONS !== (stage === 'rebuild' ? 'read' : 'write')) {
    throw new RolloutError('Stats mode does not match the selected stage.');
  }
  const liveCheckpoint = await openLiveCheckpoint(db, stage, revision);
  if (liveCheckpoint.after) {
    log('Resuming stats after the last committed batch.');
  }
  await rebuildOpinionStats(db, true, { livePace: pace ?? createLiveOpinionPace(log), liveCheckpoint });
  log('Stats rebuild complete. Check personal and public reads.');
}
