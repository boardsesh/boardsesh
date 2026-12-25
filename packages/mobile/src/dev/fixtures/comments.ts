import type { Comment } from '@boardsesh/shared-schema';

const NOW = Date.now();
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

let made = 0;
/** A comment on the story's video. */
export const comment = (changes: Partial<Comment> = {}): Comment => {
  made += 1;
  const createdAt = ago(made * 25);
  return {
    uuid: `comment-${made}`,
    userId: 'story-sam',
    userDisplayName: 'Sam',
    entityType: 'climb_video',
    entityId: 'story-theirs',
    parentCommentUuid: null,
    body: 'That heel at 0:07!',
    isDeleted: false,
    replyCount: 0,
    upvotes: 0,
    downvotes: 0,
    voteScore: 0,
    userVote: 0,
    createdAt,
    updatedAt: createdAt,
    ...changes,
  };
};

const by = (userId: string, userDisplayName: string) => ({ userId: `story-${userId}`, userDisplayName });
export const ASKED = comment({ ...by('robin', 'Robin'), body: 'Is the left foot on the small one?', replyCount: 2 });
export const MINE = comment({ ...by('me', 'Alex'), body: 'Sent it the same way. 0:12 is where I always fell.' });
export const COMMENTS: readonly Comment[] = [
  comment({ body: 'That heel at 0:07! Never thought of putting it so high.' }),
  ASKED,
  MINE,
  comment({
    ...by('long', 'Maximiliana Featherstonehaugh-Montgomery'),
    body: 'Try turning your hip in at 0:03 and pulling with the left heel before you move the right hand. It feels far, and then it doesn’t. From there the last three moves are only about staying calm.',
  }),
  comment({ ...by('kim', 'Kim'), body: 'So smooth 👏' }),
  comment({ ...by('jo', 'Jo'), body: 'What size are you? I can’t reach the third hold at all.' }),
  comment({ ...by('noor', 'Noor'), body: 'Going to try this on Thursday.' }),
  comment({ ...by('lee', 'Lee'), body: 'Kneebar at 0:09?' }),
];
/** Newest first, as the server has them. */
export const ANSWERS: readonly Comment[] = [
  comment({ ...by('robin', 'Robin'), body: 'Thanks! Going up tonight.', parentCommentUuid: ASKED.uuid }),
  comment({
    ...by('morgan', 'Morgan'),
    body: 'Yes, right on the edge of it, see 0:05.',
    parentCommentUuid: ASKED.uuid,
  }),
];
