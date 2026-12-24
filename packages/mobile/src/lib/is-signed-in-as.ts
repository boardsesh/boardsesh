import { readLocalUserId } from './local-user-id';

/**
 * Whether the token on this phone is this account's. A cached profile or id can still name the
 * account before for a moment. False when the token can't be read.
 */
export const isSignedInAs = async (userId: string): Promise<boolean> =>
  (await readLocalUserId().catch(() => undefined)) === userId;
