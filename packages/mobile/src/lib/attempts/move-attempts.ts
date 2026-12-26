import type { Archive } from './archive';
import { parseRow } from './catalog';
import { postLinks } from './post-links';
import { readProject, type AttemptProject } from './types';

/**
 * Files saved videos under another climb. The files stay where they are. On a new climb they are numbered
 * after the videos already there, in the order they were filmed.
 */
export function moveAttempts(
  archive: Archive,
  ids: readonly string[],
  target: AttemptProject,
  isPostGone: (postId: string) => boolean = () => false,
) {
  // Only the climb. Anything else on the object belongs to another video.
  const project = readProject(target);
  return archive.change(ids, async (id) => {
    const { catalog } = archive;
    const row = await catalog.find(id);
    if (!row) {
      throw new Error('Missing clip');
    }
    const { boardName, climbUuid, attemptNumber, postId } = parseRow(row);
    // Its public copy is on the other climb.
    if (postId && !isPostGone(postId)) {
      throw new Error('Already shared');
    }
    const isSameClimb = boardName === project.boardName && climbUuid === project.climbUuid;
    await archive.edit(id, {
      ...project,
      postId: null,
      attemptNumber: isSameClimb ? attemptNumber : await catalog.nextNumber(project),
    });
    // Its post is gone, also when this change is rolled back.
    postLinks.settle(id);
  });
}
