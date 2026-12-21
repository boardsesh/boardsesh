import 'server-only';
import { eq } from 'drizzle-orm';
import {
  accountEmailRequired,
  accountEmailProof,
  lockAccountEmailSnapshot,
  type AccountEmailRow,
} from '@boardsesh/db/queries/account-email';
import { verificationRequestUrl } from './canonical-auth-url';
import { users, userCredentials } from '@/app/lib/db/schema';
import { getDb } from '@/app/lib/db/db';

// bcrypt runs outside the transaction. A later reset must not let an earlier
// password inherit the inbox proof written by that reset.
export function checkPasswordOwner(snapshot: Pick<AccountEmailRow, 'id' | 'email' | 'passwordHash'>) {
  return getDb().transaction(async (transaction) => {
    if (!(await lockAccountEmailSnapshot(transaction, snapshot))) {
      return null;
    }
    const [credential] = await transaction
      .select({ hash: userCredentials.passwordHash })
      .from(userCredentials)
      .where(eq(userCredentials.userId, snapshot.id))
      .for('update');
    if (!credential || credential.hash !== snapshot.passwordHash) {
      return null;
    }
    const proof = await accountEmailProof(transaction, snapshot.id, snapshot.email);
    return proof?.requiresPasswordReset ? null : !!proof;
  });
}

export async function passwordEmailAdmission(user: { id: string; email?: string | null }) {
  if (!user.email) {
    return false;
  }
  if (accountEmailRequired()) {
    if (!('confirmed' in user) || typeof user.confirmed !== 'boolean') {
      return false;
    }
    return user.confirmed ? true : verificationRequestUrl();
  }
  // By the ID authorize proved. The same text may name several legacy accounts.
  const db = getDb();
  const [owner] = await db.select().from(users).where(eq(users.id, user.id)).limit(1);
  return process.env.EMAIL_VERIFICATION_ENABLED === 'true' && owner && !owner.emailVerified
    ? verificationRequestUrl()
    : true;
}
