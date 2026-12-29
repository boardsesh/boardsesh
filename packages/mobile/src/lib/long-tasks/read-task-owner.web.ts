import type { SignedInAccount } from '../../offline/offline-sync-adapter';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../auth-store';
import { readLocalUserId } from '../local-user-id';

/** The browser's token can't be read, so this is the identity its session last confirmed. That one isn't cached. */
export async function readTaskOwner(): Promise<SignedInAccount> {
  const generation = captureAuthCredentialGeneration();
  const userId = await readLocalUserId();
  return userId && isAuthCredentialGenerationCurrent(generation)
    ? { status: 'signed-in', userId }
    : { status: 'unsettled' };
}
