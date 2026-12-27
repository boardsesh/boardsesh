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

/** What is asked once for all of them. */
export type SharedAnswers = { mayFetch: MayFetch; occupied: () => ReturnType<typeof postedSends> };

/**
 * One question about mobile data, and one look through everything they have posted. No answer is no answer: then the
 * next one looks itself.
 */
export function shareAnswers(
  archive: Archive,
  sends: readonly Pick<SendToPost, 'attempt'>[],
  mayFetch: MayFetch,
): SharedAnswers {
  let isFine: Promise<boolean> | undefined;
  let posted: ReturnType<typeof postedSends> | undefined;
  const projects = sends.map(({ attempt }) => attempt);
  return {
    mayFetch: () => (isFine ??= mayFetch()),
    occupied: () =>
      (posted ??= postedSends(archive.owner, projects, () => archive.current()).catch((error: unknown) => {
        posted = undefined;
        throw error;
      })),
  };
}

type SendsToQueue = {
  archive: Archive;
  /** What they said yes to, for the people that the question named. */
  sends: readonly SendToPost[];
  generation: number;
  mayFetch: MayFetch;
  askLogs: AskLogs;
  t: TFunction<'video'>;
  /** For one from before a restart: which video in their photos it was, and what the others of then ask with it. */
  before?: { source?: PostSource; shared: SharedAnswers };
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
export function sendJobs({ archive, sends, generation, mayFetch, askLogs, t, before }: SendsToQueue): PostJob[] {
  const ofAll = before?.shared ?? shareAnswers(archive, sends, mayFetch);
  const logChanged = { words: t('sendBatch.logChanged'), canTryAgain: false };

  return sends.map((approved) => {
    const { attempt, edit, log } = approved;
    // Once its log is saved, a second try is on that one.
    let send = approved;
    let answers = ofAll;
    return {
      climb: log.target.climb,
      logUuid: log.uuid,
      edit,
      clipMs: attempt.durationMs,
      bytes: attempt.bytes,
      uri: archive.uri(attempt.id) ?? '',
      saved: () => savedSend(send, before?.source),
      // It only borrows the file, for as long as `run` takes.
      dispose() {},
      async run({ id, signal, keep }) {
        let isDone = false;
        let problem: JobProblem | null = null;
        let isLogChanged = false;
        const { occupied, mayFetch: mayFetchThis } = answers;
        // A second try is their own tap, so it asks everything again.
        answers = shareAnswers(archive, [approved], mayFetch);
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
            mayFetch: mayFetchThis,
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
