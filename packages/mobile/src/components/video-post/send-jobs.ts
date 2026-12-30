import type { TFunction } from 'i18next';
import type { MayFetch } from '../../lib/attempts/open-latest';
import type { PostSource } from '../../lib/attempts/post-links';
import type { Archive } from '../../lib/attempts/use-archive';
import { isMeteredNow } from '../../lib/connectivity/metered';
import type { JobProblem, PostJob } from '../../lib/video-post/post-jobs';
import { asItIsNow, savedSend } from '../../lib/video-post/post-markers';
import { postedSends } from '../../lib/video-post/posted-sends';
import { queueSends, type SendToPost } from '../../lib/video-post/send-batch';
import { opensUpTo } from '../climb-videos/who-watches';
import { skipProblem } from './problem-words';
import type { BatchLog } from './use-batch-logs';

type AskLogs = (about: readonly SendToPost[], signal: AbortSignal) => Promise<ReadonlyMap<string, BatchLog>>;

export type CheckPosts = () => ReturnType<typeof postedSends>;

/** Look through everything they have posted once. If the lookup fails, the next job tries again. */
export function checkPostsTogether(archive: Archive, sends: readonly Pick<SendToPost, 'attempt'>[]): CheckPosts {
  let posted: ReturnType<typeof postedSends> | undefined;
  const projects = sends.map(({ attempt }) => attempt);
  return () =>
    (posted ??= postedSends(archive.owner, projects, () => archive.current()).catch((error: unknown) => {
      posted = undefined;
      throw error;
    }));
}

type SendsToQueue = {
  archive: Archive;
  /** What they said yes to, for the people that the question named. */
  sends: readonly SendToPost[];
  generation: number;
  waitForWifi: boolean;
  fetchPermission: (count: number) => MayFetch;
  askLogs: AskLogs;
  t: TFunction<'video'>;
  /** For one from before a restart: which video in their photos it was, and what the others of then ask with it. */
  before?: { source?: PostSource; occupied: CheckPosts };
};

/** Nobody gets to watch whom the question didn't name. */
function isForThem({ attempt, log: { audience } }: SendToPost, logs: ReadonlyMap<string, BatchLog>): boolean {
  const now = logs.get(attempt.id);
  if (!now || now.needsReview) {
    return false;
  }
  return audience === 'public' || audience === now.audience || opensUpTo(audience, now.audience) === null;
}

/** One job for each of several sends, so one that goes wrong keeps none of the others back. */
export function sendJobs({
  archive,
  sends,
  generation,
  waitForWifi,
  fetchPermission,
  askLogs,
  t,
  before,
}: SendsToQueue): PostJob[] {
  // A restart can bring back sends from unrelated batches. Share the lookup across those, never a data answer.
  const checkAll = before?.occupied ?? checkPostsTogether(archive, sends);
  const mayFetchAll = fetchPermission(sends.length);
  const logChanged = { words: t('sendBatch.logChanged'), canTryAgain: false };

  return sends.map((approved) => {
    const { attempt, edit, log } = approved;
    // Once its log is saved, a second try is on that one.
    let send = approved;
    let tried = false;
    return {
      climb: log.target.climb,
      logUuid: log.uuid,
      edit,
      clipMs: attempt.durationMs,
      bytes: attempt.bytes,
      uri: archive.uri(attempt.id) ?? '',
      attemptId: attempt.id,
      saved: () => savedSend(send, before?.source, waitForWifi),
      // It only borrows the file, for as long as `run` takes.
      dispose() {},
      async run({ id, signal, keep }) {
        let isDone = false;
        let problem: JobProblem | null = null;
        let isLogChanged = false;
        // A second try is their own tap, so it asks everything again.
        const occupied = tried ? checkPostsTogether(archive, [approved]) : checkAll;
        const mayFetch = tried ? fetchPermission(1) : mayFetchAll;
        tried = true;
        // What was filmed here stays a file until it is cut.
        const letGo = archive.films.hold();
        try {
          try {
            send = await asItIsNow(archive, send, before?.source);
          } catch {
            return skipProblem(t, 'other');
          }
          await queueSends({
            archive,
            selected: [{ ...send, postId: id }],
            generation,
            signal,
            mayFetch,
            waitForWifi,
            occupied,
            isMetered: isMeteredNow,
            isLogStillGood: async (item) => {
              isLogChanged = !isForThem(item, await askLogs([item], signal));
              return !isLogChanged;
            },
            onLogSaved: (_id, on) => {
              send = {
                ...send,
                log: { ...send.log, uuid: on.uuid, isSavedHere: true, settle: async () => on },
              };
              keep();
            },
            onQueued: () => {
              isDone = true;
            },
            onSkipped: (_id, reason) => {
              problem = reason === 'other' && isLogChanged ? logChanged : skipProblem(t, reason);
            },
          });
        } catch {
          // It asks the server first whether the climb has a video of theirs already.
          problem = { words: t('sendBatch.offline'), canTryAgain: true };
        } finally {
          letGo();
        }
        return isDone ? null : (problem ?? skipProblem(t, 'other'));
      },
    };
  });
}
