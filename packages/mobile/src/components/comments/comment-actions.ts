import type { Comment } from '@boardsesh/shared-schema';

/** What the comments are on, when that is the viewer's own. */
export type OwnPlace = 'video' | 'log';

/** What the ⋯ on a comment has, in this order. */
export type CommentAction = 'delete' | 'remove' | 'report' | 'block';

export const ACTION_ICONS: Record<CommentAction, string> = {
  delete: 'trash',
  remove: 'minus.bubble',
  report: 'flag',
  block: 'nosign',
};

/** Whoever has a video or a log decides what stays under it. A place whose comment went has nothing to do anything with. */
export function commentActions(
  { userId, isDeleted }: Pick<Comment, 'userId' | 'isDeleted'>,
  viewer: { userId: string | undefined; owns: OwnPlace | null },
): readonly CommentAction[] {
  if (isDeleted || !viewer.userId) {
    return [];
  }
  if (userId === viewer.userId) {
    return ['delete'];
  }
  return viewer.owns ? ['remove', 'report', 'block'] : ['report', 'block'];
}
