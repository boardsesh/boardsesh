import type { Comment } from '@boardsesh/shared-schema';

/** What the ⋯ on a comment has, in this order. */
export type CommentAction = 'delete' | 'remove' | 'report' | 'block';

export const ACTION_ICONS: Record<CommentAction, string> = {
  delete: 'trash',
  remove: 'minus.bubble',
  report: 'flag',
  block: 'nosign',
};

/** Whoever has a video decides what stays under it. A place whose comment went has nothing to do anything with. */
export function commentActions(
  { userId, isDeleted }: Pick<Comment, 'userId' | 'isDeleted'>,
  viewer: { userId: string | undefined; hasTheVideo: boolean },
): readonly CommentAction[] {
  if (isDeleted || !viewer.userId) {
    return [];
  }
  if (userId === viewer.userId) {
    return ['delete'];
  }
  return viewer.hasTheVideo ? ['remove', 'report', 'block'] : ['report', 'block'];
}
