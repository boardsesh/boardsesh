import { createHash } from 'node:crypto';
import { normalizeAccountEmail } from '@boardsesh/auth-protocol/account-email';
import {
  accountEmailProof,
  accountEmailProofsEnabled,
  recordAccountEmailProof,
} from '@boardsesh/db/queries/account-email';
import {
  authEmailReservationMembers,
  authEmailReservations,
  authSubjectCutoffs,
  userCredentials,
  users,
} from '@boardsesh/db/schema/auth';
import { and, eq, isNull } from 'drizzle-orm';
import {
  captureIdentityAuthority,
  revalidateIdentityAuthority,
  type IdentityAuthorityReceipt,
} from '../authority/router';
import { bindIdentityAuthority } from '../authority/identity-authority';
import { createAuthorityAdapter } from '../authority/adapter';
import { transactionSettings } from '../current-store/command-context';
import { assertPreEnforcementManifest } from '../current-store/pre-enforcement-context';
import {
  CURRENT_EMAIL_NORMALIZER_VERSION,
  lockIdentityManifest,
  lockSubjectRow,
  type CurrentStoreTransaction,
} from '../current-store/foundation-context';
import { lockKeyReservation, reserveEnforcedEmail } from '../current-store/email-reservations';
import { registrationEmailHolders } from '../current-store/registration-context';

export async function emailAuthority(transaction: CurrentStoreTransaction) {
  await transactionSettings(transaction);
  const manifest = await lockIdentityManifest(transaction);
  if (manifest?.phase !== 'enforced') {
    assertPreEnforcementManifest(manifest);
    return;
  }
  return captureIdentityAuthority(transaction, {
    expectedProjectionId: manifest.projectionId,
    expectedNormalizerVersion: CURRENT_EMAIL_NORMALIZER_VERSION,
  });
}

// Neither a raw credential nor a password hash belongs in an email request.
export function passwordVersion(hash: string, generation: number) {
  return createHash('sha256')
    .update(JSON.stringify(['email-change', generation, hash]))
    .digest('hex');
}

export async function lockEmailOwner(
  transaction: CurrentStoreTransaction,
  userId: string,
  authority?: IdentityAuthorityReceipt,
) {
  const user = await lockSubjectRow(transaction, userId);
  if (!user) {
    return null;
  }
  const [cutoff] = await transaction.select().from(authSubjectCutoffs).where(eq(authSubjectCutoffs.userId, userId));
  if (cutoff?.deletedAt) {
    return null;
  }
  const credential = authority
    ? await bindIdentityAuthority(transaction, authority).readPassword(userId, 'update')
    : (
        await transaction
          .select({ passwordHash: userCredentials.passwordHash })
          .from(userCredentials)
          .where(eq(userCredentials.userId, userId))
          .for('update')
      )[0];
  const proof = await accountEmailProof(transaction, userId, user.email);
  const generation = cutoff?.generation ?? 0;
  return {
    id: userId,
    email: user.email,
    createdAt: user.createdAt,
    generation,
    proofAt: proof?.verifiedAt ?? null,
    requiresPasswordReset: !!credential && !!proof?.requiresPasswordReset,
    version: credential ? passwordVersion(credential.passwordHash, generation) : null,
  };
}

type EmailOwner = NonNullable<Awaited<ReturnType<typeof lockEmailOwner>>>;

/** Check both reservations before sending and again when spending a link.
 * The caller locks the target creation key before locking the user. */
export async function canReplaceAddress(
  transaction: CurrentStoreTransaction,
  owner: EmailOwner,
  target: string,
  authority?: IdentityAuthorityReceipt,
) {
  if ((await registrationEmailHolders(transaction, target)).length) {
    return false;
  }
  if (authority) {
    const previous = normalizeAccountEmail(owner.email);
    const oldKey = await lockKeyReservation(transaction, previous);
    if (
      !oldKey ||
      oldKey.state !== 'owned' ||
      oldKey.ownerUserId !== owner.id ||
      oldKey.basisProjectionId !== authority.projectionId ||
      (await lockKeyReservation(transaction, target))
    ) {
      return false;
    }
  }
  return true;
}

export async function replaceAddress(
  transaction: CurrentStoreTransaction,
  owner: EmailOwner,
  target: string,
  authority?: IdentityAuthorityReceipt,
) {
  if (!(await canReplaceAddress(transaction, owner, target, authority))) {
    return false;
  }
  if (authority) {
    const previous = normalizeAccountEmail(owner.email);
    await reserveEnforcedEmail(transaction, {
      rawEmail: target,
      requestedUserId: owner.id,
      expectedProjectionId: authority.projectionId,
      expectedWriterEpoch: authority.epoch,
      expectedNormalizerVersion: authority.normalizerVersion,
    });
    const removed = await transaction
      .delete(authEmailReservationMembers)
      .where(eq(authEmailReservationMembers.normalizedEmail, previous))
      .returning();
    if (removed.length !== 1 || removed[0].userId !== owner.id) {
      throw new Error('Inconsistent account email owner');
    }
    await transaction.delete(authEmailReservations).where(eq(authEmailReservations.normalizedEmail, previous));
  }
  // Both authorities share users. Use the selected writer even during a mirror rollout.
  if (authority?.authority === 'better-auth') {
    const adapter = createAuthorityAdapter(transaction)({ logger: { disabled: true }, telemetry: { enabled: false } });
    const updated = await adapter.update({
      model: 'user',
      where: [
        { field: 'id', value: owner.id },
        { field: 'email', value: owner.email },
      ],
      update: { email: target, emailVerified: true },
    });
    if (!updated) {
      throw new Error('Account changed during confirmation');
    }
  } else {
    const [updated] = await transaction
      .update(users)
      .set({ email: target, emailVerified: new Date(), updatedAt: new Date() })
      .where(and(eq(users.id, owner.id), eq(users.email, owner.email)))
      .returning({ id: users.id });
    if (!updated) {
      throw new Error('Account changed during confirmation');
    }
  }
  if (authority) {
    await revalidateIdentityAuthority(transaction, authority);
  }
  return true;
}

export async function markResetEmail(
  transaction: CurrentStoreTransaction,
  user: typeof users.$inferSelect,
  verifiedAt: Date,
) {
  if (accountEmailProofsEnabled()) {
    await recordAccountEmailProof(transaction, user.id, user.email, 'reset');
  } else if (!user.emailVerified) {
    await transaction
      .update(users)
      .set({ emailVerified: verifiedAt, updatedAt: verifiedAt })
      .where(and(eq(users.id, user.id), isNull(users.emailVerified)));
  }
}
