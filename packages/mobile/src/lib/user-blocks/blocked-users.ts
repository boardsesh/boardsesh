import type { Query, QueryClient } from '@tanstack/react-query';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../auth-store';
import { goneVideos } from '../climb-videos/gone-videos';
import { reportHandledError } from '../error-reporting';
import { withoutRequest } from '../graphql/without-request';
import { RECENT_BETA_LINKS_QUERY_KEY } from '../graphql/query-keys';
import { isTouchedByOwnChange, refreshAfterOwnPrivacyChange } from '../privacy/privacy-cache';
import { blockTrouble, type BlockTrouble } from './block-trouble';
import { dropTheirRows } from './their-rows';
import { blockUser, unblockUser, type BlockedUser } from './user-block-requests';

const ROOT = 'blockedUsers';

/** `generation` is `useAuthGeneration`'s: a block belongs to the account that made it. */
export const blockedUsersKey = (generation: number) => [ROOT, generation] as const;

type Client = Pick<
  QueryClient,
  'cancelQueries' | 'invalidateQueries' | 'refetchQueries' | 'removeQueries' | 'setQueriesData'
>;
type Blocked = readonly BlockedUser[];

const isAbout = (userId: string) => (query: Query) =>
  query.queryKey[0] !== ROOT && JSON.stringify(query.queryKey).includes(userId);
/** Reels on climbs. Their rows don't say who added them, so one of theirs can't be picked out. */
const isAnonymous = ({ queryKey }: Query) => queryKey[0] === 'betaLinks' || queryKey[0] === RECENT_BETA_LINKS_QUERY_KEY;

/**
 * What was asked before a block or an unblock is stopped: that answer would still have them, or still
 * miss them. Their own pages, kept for the next visit, would show for a moment before the new answer.
 */
async function forgetThem(client: Client, userId: string): Promise<void> {
  await client.cancelQueries({ predicate: isTouchedByOwnChange });
  const isTheirs = isAbout(userId);
  client.removeQueries({ type: 'inactive', predicate: (query) => isTheirs(query) || isAnonymous(query) });
}

/** One block or unblock changes nearly every list there is, so everything on screen is asked for again. */
function setBlocked(client: Client, account: number, change: (blocked: Blocked) => Blocked): void {
  client.setQueriesData<Blocked>({ queryKey: blockedUsersKey(account) }, (blocked) => blocked && change(blocked));
  void refreshAfterOwnPrivacyChange(client);
}

async function troubleWith(op: 'block' | 'unblock', request: Promise<boolean>): Promise<BlockTrouble | null> {
  try {
    await request;
    return null;
  } catch (error) {
    const trouble = blockTrouble(error);
    if (trouble === 'failed') {
      reportHandledError(withoutRequest(error), { tags: { source: 'user-blocks', op } });
    }
    return trouble;
  }
}

// Somebody else can have signed in by the time the server answers. The block is still the first account's, and
// nothing on this phone changes for the next one.

/** Resolves why it did not work, or null once they are blocked and off every screen. */
export async function block(client: Client, climber: Omit<BlockedUser, 'blockedAt'>): Promise<BlockTrouble | null> {
  const { id } = climber;
  const account = captureAuthCredentialGeneration();
  const trouble = await troubleWith('block', blockUser(id));
  if (trouble === null && isAuthCredentialGenerationCurrent(account)) {
    goneVideos.hideClimber(id);
    await forgetThem(client, id);
    dropTheirRows(client, id);
    setBlocked(client, account, (blocked) => [
      { ...climber, blockedAt: new Date().toISOString() },
      ...blocked.filter((each) => each.id !== id),
    ]);
  }
  return trouble;
}

/** Resolves why it did not work, or null once they are unblocked. */
export async function unblock(client: Client, id: string): Promise<BlockTrouble | null> {
  const account = captureAuthCredentialGeneration();
  const trouble = await troubleWith('unblock', unblockUser(id));
  if (trouble === null && isAuthCredentialGenerationCurrent(account)) {
    goneVideos.show(id);
    await forgetThem(client, id);
    // Their open profile first: with the answer from before, it would look like a private one.
    await client.refetchQueries({ type: 'active', predicate: isAbout(id) });
    setBlocked(client, account, (blocked) => blocked.filter((each) => each.id !== id));
  }
  return trouble;
}
