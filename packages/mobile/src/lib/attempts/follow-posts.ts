import { postFates } from '../climb-videos/post-fates';
import type { Posts } from '../video-post/post-queue';
import { videoPosts } from '../video-post/video-posts';
import type { Archive } from './archive';
import { parseRow } from './catalog';
import { archiveRevision, subscribeArchive } from './changes';
import { postLinks } from './post-links';
import { linkPosts } from './published-attempt';

/** What a post is called now, by each id it had before. One that is being taken back is no name for another. */
const newNames = (posts: Posts): ReadonlyMap<string, string> =>
  new Map(
    posts.flatMap(({ id, stage, earlierIds }) =>
      stage.kind === 'stopping' ? [] : earlierIds.map((earlier) => [earlier, id] as const),
    ),
  );

/** Its copy is not done, or never was: closed in between, the server has not heard of it. */
const canFallThrough = ({ stage, asked }: Posts[number]) =>
  stage.kind === 'copying' || (stage.kind === 'failed' && stage.reason === 'file-gone' && !asked);

/** Posts that the queue has for good, and whose attempt doesn't know yet. The app can be closed between those two. */
function linkQueued(posts: Posts) {
  for (const post of posts) {
    const { id, owner, attempt, logUuid, climb, stage } = post;
    if (attempt && stage.kind !== 'stopping' && !canFallThrough(post)) {
      const { id: attemptId, ...known } = attempt;
      const { angle, isMirror } = climb;
      postLinks.keep(attemptId, {
        owner,
        postId: id,
        log: logUuid === null ? null : { uuid: logUuid, angle, isMirror },
        ...known,
      });
      videoPosts.linked(id);
    }
  }
}

/**
 * Remembers what this phone sent, of which attempt, and under which new id. It does so without the library: that one can fail to open
 * for as long as the queue still knows. Returns the way to stop.
 */
export function rememberPosts(): () => void {
  const remember = () => {
    const { posts } = videoPosts.getState();
    if (posts.length === 0) {
      return;
    }
    linkQueued(posts);
    postFates.sentHere(posts.map(({ id }) => id));
    // The queue only ever has the posts of one account.
    postFates.sentAgain(posts[0].owner, newNames(posts));
  };
  remember();
  return videoPosts.subscribe(remember);
}

async function renamePosts(archive: Archive, names: ReadonlyMap<string, string>): Promise<void> {
  if (names.size === 0) {
    return;
  }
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
 * the new one, and also the first one if that couldn't be written down when it was posted. What still has to be done
 * is kept on the phone, so it also happens after a restart, a sign-out, or a library that couldn't be written to
 * until long after the video was live. Returns the way to stop.
 */
export function followPosts(archive: Archive): () => void {
  let done = '';
  let isBusy = false;
  const follow = () => {
    const names = postFates.newNames(archive.owner);
    const hasLinks = postLinks.of(archive.owner).length > 0;
    if ((names.size === 0 && !hasLinks) || isBusy || !archive.current()) {
      return;
    }
    // An attempt gets the id of its post just after the post is queued, so a name is needed for that long.
    const queued = new Set(videoPosts.getState().posts.map(({ id }) => id));
    const settled = [...names].flatMap(([earlier, id]) => (queued.has(id) ? [] : [earlier]));
    // The queue tells about every percent. There is only something to do after another name or another attempt.
    const revision = archiveRevision();
    const now = `${revision} ${[...names].join(' ')} ${settled.join(' ')}`;
    if (now === done && !hasLinks) {
      return;
    }
    isBusy = true;
    // First the links: one of them can still have the old id of a post.
    void linkPosts(archive)
      .then(async (complete) => {
        await renamePosts(archive, names);
        return complete;
      })
      .then(
        (complete) => {
          isBusy = false;
          done = now;
          const waiting = new Set(postLinks.of(archive.owner).map(([, link]) => link.postId));
          postFates.renamed(settled.filter((id) => !waiting.has(id)));
          // A foreground refresh can finish while the phone is still answering
          // an older request. Retry once for that news, never just for a miss.
          if (complete || archiveRevision() !== revision) {
            follow();
          }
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
