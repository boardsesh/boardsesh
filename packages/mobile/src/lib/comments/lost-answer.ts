import type { QueryClient } from '@tanstack/react-query';
import type { AddCommentMutationVariables } from '@boardsesh/graphql/operations';
import type { PrivacyPublicationInput } from '@boardsesh/graphql/operations/privacy';
import type { Comment } from '@boardsesh/shared-schema';
import { commentsHere, hasNewest } from './comment-cache';
import { readComments, type CommentedOn } from './comment-requests';

// A comment can go up while its answer gets lost on the way back. Sending it again would put it there twice, and
// the server can't tell that from somebody who means it.

type Written = Pick<AddCommentMutationVariables['input'], 'body' | 'parentCommentUuid'> & {
  privacy?: PrivacyPublicationInput;
};

/** A comment that was sent, and what the phone knew right before. */
export type CommentTry = {
  on: CommentedOn;
  body: string;
  parent: string | null;
  /** Who it was for. Null when it went out more than once, and not for the same people. */
  audience: string | null;
  /** The comments this phone had. The same words among those are from another time. */
  before: ReadonlySet<string>;
  /** Null when the phone had the newest ones, and `before` is enough to go by. */
  since: number | null;
};

const NEWEST = 20;
/** The clocks of a phone and the server can be this far apart. */
const CLOCK_SLACK_MS = 10 * 60_000;

/** What went up from this phone and was answered for, so it can't be the one that got lost. */
const wentUp = new Set<string>();
export const rememberUp = ({ uuid }: Pick<Comment, 'uuid'>): void => void wentUp.add(uuid);

const audienceOf = ({ privacy }: Written): string =>
  privacy ? `${privacy.audience} ${privacy.privacyRevision}` : 'nobody chose';

export const rememberTry = (
  client: Pick<QueryClient, 'getQueriesData' | 'getQueryData'>,
  on: CommentedOn,
  written: Written,
  now: Date,
): CommentTry => ({
  on,
  body: written.body,
  parent: written.parentCommentUuid ?? null,
  audience: audienceOf(written),
  before: new Set(commentsHere(client, on).map(({ uuid }) => uuid)),
  since: hasNewest(client, on, written.parentCommentUuid ?? null) ? null : now.getTime() - CLOCK_SLACK_MS,
});

export const isSameTry = (
  last: CommentTry | null,
  { entityType, entityId }: CommentedOn,
  { body, parentCommentUuid }: Written,
): last is CommentTry =>
  last !== null &&
  last.on.entityType === entityType &&
  last.on.entityId === entityId &&
  last.body === body &&
  last.parent === (parentCommentUuid ?? null);

export const isForTheSame = ({ audience }: CommentTry, written: Written): boolean => audience === audienceOf(written);

/** The same try, going out once more. */
export const again = (last: CommentTry, written: Written): CommentTry =>
  isForTheSame(last, written) ? last : { ...last, audience: null };

/** Theirs, new, with the same words in the same place. Fails when the server can't be asked. */
export async function findLostComment(
  { on, body, parent, before, since }: CommentTry,
  userId: string | undefined,
): Promise<Comment | null> {
  if (!userId) {
    return null;
  }
  const { comments } = await readComments(on, parent, NEWEST, 0);
  return (
    comments.find(
      (each) =>
        each.userId === userId &&
        each.body === body &&
        !before.has(each.uuid) &&
        !wentUp.has(each.uuid) &&
        (since === null || Date.parse(each.createdAt) >= since),
    ) ?? null
  );
}
