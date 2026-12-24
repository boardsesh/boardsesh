import type { PostEngineIO } from './post-engine-io';
import type { VideoPost } from './video-post';

/** The account that posted this video is not the one signed in, at least not yet. */
export class NotSignedInYet extends Error {}

/** The token can change hands a moment before the queue hears about it, so every request checks first. */
export function asOwner({ server, isOwner }: Pick<PostEngineIO, 'server' | 'isOwner'>): PostEngineIO['server'] {
  const checked =
    <Reply>(request: (post: VideoPost) => Promise<Reply>) =>
    async (post: VideoPost): Promise<Reply> => {
      if (!(await isOwner(post.owner))) {
        throw new NotSignedInYet();
      }
      return request(post);
    };
  return {
    post: checked((post) => server.post(post)),
    find: checked((post) => server.find(post)),
    remove: checked((post) => server.remove(post)),
  };
}
