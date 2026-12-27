import type { PostEngine } from './post-engine-io';

/** What the jobs ask of the upload queue about one that both can have: by the same id. */
export const queueOfJobs = ({ getState, discard }: Pick<PostEngine, 'getState' | 'discard'>) => ({
  isQueued: (id: string) => getState().posts.some((post) => post.id === id || post.earlierIds.includes(id)),
  /** Only one that the server was never asked about. That one is gone at once, and nothing of it can still go up. */
  dropUncopied(id: string) {
    const post = getState().posts.find((each) => each.id === id);
    if (post && !post.asked && post.stage.kind === 'failed' && post.stage.reason === 'file-gone') {
      discard(id);
    }
  },
});
