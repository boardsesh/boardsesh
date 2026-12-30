import type { PostEngine } from './post-engine-io';
import type { PostJobs } from './post-jobs';
import { NO_POSTS, type PostView, type PostViews } from './post-views';

/** What is made ready and what is in the upload queue, as one list: to a climber both are being posted. */
export type VideoPosts = PostEngine & Pick<PostJobs, 'add' | 'isPosting' | 'leftovers' | 'resume' | 'giveUp'>;

export function withJobs(
  queue: PostEngine,
  queued: PostViews,
  jobs: PostJobs,
): { posts: VideoPosts; views: PostViews } {
  // One goes by the same id in both. While the queue takes its copy it is in both, and the queue knows more about it.
  const notQueued = (belongs: (view: PostView) => boolean) =>
    jobs.views().filter((view) => belongs(view) && queued.byId(view.id) === null);

  const lists = new Map<string, readonly PostView[]>();
  const list = (key: string, inQueue: readonly PostView[], belongs: (view: PostView) => boolean) => {
    const made = notQueued(belongs);
    const now = made.length === 0 ? inQueue : [...inQueue, ...made];
    const before = lists.get(key) ?? NO_POSTS;
    if (now.length === before.length && now.every((view, index) => view === before[index])) {
      return before;
    }
    lists.set(key, now);
    return now;
  };

  return {
    posts: {
      ...queue,
      add: jobs.add,
      // Until its attempt is known to be posted, the queue is who knows.
      isPosting: (attemptId) =>
        jobs.isPosting(attemptId) ||
        queue.getState().posts.some(({ attempt, stage }) => attempt?.id === attemptId && stage.kind !== 'stopping'),
      leftovers: jobs.leftovers,
      resume: jobs.resume,
      giveUp: jobs.giveUp,
      setOwner(owner) {
        jobs.setOwner(owner);
        queue.setOwner(owner);
        jobs.wake();
      },
      tryAgain: (id) => jobs.tryAgain(id) ?? queue.tryAgain(id),
      discard(id) {
        jobs.discard(id);
        queue.discard(id);
      },
      subscribe(listener) {
        const stops = [queue.subscribe(listener), jobs.subscribe(listener)];
        return () => stops.forEach((stop) => stop());
      },
    },
    views: {
      all: () => list('', queued.all(), () => true),
      byId: (id) => queued.byId(id) ?? jobs.views().find((view) => view.id === id) ?? null,
      onClimb: (boardName, climbUuid) =>
        list(
          `${boardName}:${climbUuid}`,
          queued.onClimb(boardName, climbUuid),
          ({ climb }) => climb.boardName === boardName && climb.uuid === climbUuid,
        ),
    },
  };
}
