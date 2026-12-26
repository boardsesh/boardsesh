import { postFates } from '../climb-videos/post-fates';
import type { Posts } from '../video-post/post-queue';
import { videoPosts } from '../video-post/video-posts';
import type { Archive } from './archive';
import { parseRow } from './catalog';
import { archiveRevision, subscribeArchive } from './changes';

/** What a post is called now, by each id it had before. One that was taken back has no name any more. */
const newNames = (posts: Posts): ReadonlyMap<string, string> =>
  new Map(
    posts.flatMap(({ id, stage, earlierIds }) =>
      stage.kind === 'stopping' ? [] : earlierIds.map((earlier) => [earlier, id] as const),
    ),
  );

async function renamePosts(archive: Archive, names: ReadonlyMap<string, string>): Promise<void> {
  const earlier = [...names.keys()];
  const clips = await archive.run(() =>
    archive.catalog.db.getAllAsync<{ id: string }>(
      `SELECT id FROM clips WHERE state IN ('ready','remote','missing')
       AND json_extract(payload,'$.postId') IN (${earlier.map(() => '?').join(',')})`,
      earlier,
    ),
  );
  if (clips.length === 0) {
    return;
  }
  await archive.change(
    clips.map(({ id }) => id),
    async (id) => {
      const row = await archive.catalog.find(id);
      // Read again: it can have been moved to another climb since, and then it is no post any more.
      const postId = names.get((row && parseRow(row).postId) ?? '');
      if (postId !== undefined) {
        await archive.edit(id, { postId });
      }
    },
  );
}

/**
 * A video that has to go up again gets a new id, and its saved attempt goes by the old one. This gives the attempt
 * the new one. The queue keeps the old ids with the post, so it also happens after a restart in between. Returns
 * the way to stop.
 */
export function followPosts(archive: Archive): () => void {
  let done = '';
  let isBusy = false;
  const follow = () => {
    const posts = videoPosts.getState().posts.filter(({ owner }) => owner === archive.owner);
    if (posts.length === 0 || !archive.current()) {
      return;
    }
    postFates.sentHere(posts.map(({ id }) => id));
    const names = newNames(posts);
    // The queue tells about every percent. There is only something to do after another name or another attempt.
    const now = `${archiveRevision()} ${[...names].join(' ')}`;
    if (names.size === 0 || isBusy || now === done) {
      return;
    }
    isBusy = true;
    void renamePosts(archive, names).then(
      () => {
        isBusy = false;
        done = now;
        follow();
      },
      () => {
        // The next news of the queue or of the library tries again.
        isBusy = false;
      },
    );
  };
  const stops = [videoPosts.subscribe(follow), subscribeArchive(follow)];
  follow();
  return () => stops.forEach((stop) => stop());
}
