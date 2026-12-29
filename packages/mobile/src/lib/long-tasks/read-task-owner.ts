import { readSignedInAccount, type SignedInAccount } from '../../offline/offline-sync-adapter';

/** Whose tasks may show, from the token itself. Never a cached id: that can still name the account before (#6824). */
export const readTaskOwner = (): Promise<SignedInAccount> => readSignedInAccount();
