import type { PostEngine } from '../video-post/post-engine-io';
import type { PostStage } from '../video-post/video-post';
import type { createGoneVideos } from './gone-videos';

/**
 * Tells the server's lists what this phone's queue already knows. A video the climber took back is gone
 * at once, and stays gone after the queue has forgotten it. `refresh` runs when the server has news about
 * a video: it went live, or it was deleted. Returns the way to stop.
 */
export function keepListsInStep(
  { getState, subscribe }: Pick<PostEngine, 'getState' | 'subscribe'>,
  gone: Pick<ReturnType<typeof createGoneVideos>, 'hide'>,
  refresh: () => void,
): () => void {
  let seen: ReturnType<PostEngine['getState']>['posts'] = [];
  let stages = new Map<string, PostStage['kind']>();
  const look = () => {
    const { posts } = getState();
    if (posts === seen) {
      return;
    }
    const before = stages;
    seen = posts;
    stages = new Map(posts.map(({ id, stage }) => [id, stage.kind]));
    gone.hide([...stages].flatMap(([id, kind]) => (kind === 'stopping' ? id : [])));
    const wentLive = [...stages].some(([id, kind]) => kind === 'live' && before.has(id) && before.get(id) !== 'live');
    const wasDeleted = [...before].some(([id, kind]) => kind === 'stopping' && !stages.has(id));
    if (wentLive || wasDeleted) {
      refresh();
    }
  };
  look();
  return subscribe(look);
}
