import { authSecurityMutationEvents, authSubjectCutoffs, users } from '@boardsesh/db/schema/auth';
import { and, eq, sql } from 'drizzle-orm';
import { retireDeletedSubjectEmails } from './email-reservations';
import {
  captureExpectedAuthority,
  CurrentStoreFoundationError,
  lockEnforcedProjection,
  type CurrentStoreTransaction,
  type ExpectedCurrentStoreAuthority,
} from './foundation-context';

declare const identityGenerationReceiptBrand: unique symbol;
export interface IdentityGenerationMutationReceipt {
  readonly [identityGenerationReceiptBrand]: true;
}
interface ReceiptBinding {
  readonly transaction: CurrentStoreTransaction;
  readonly userId: string;
  readonly previousGeneration: number;
  readonly generation: number;
  readonly operationId: string;
  readonly kind: CurrentSecurityMutationKind;
}
const generationReceipts = new WeakMap<IdentityGenerationMutationReceipt, ReceiptBinding>();

// Not exported: only this module's checked SQL mutation can mint a capability.
function mintGenerationReceipt(
  transaction: CurrentStoreTransaction,
  userId: string,
  previousGeneration: number,
  generation: number,
  operationId: string,
  kind: CurrentSecurityMutationKind,
): IdentityGenerationMutationReceipt {
  const receipt = Object.freeze({}) as IdentityGenerationMutationReceipt;
  generationReceipts.set(
    receipt,
    Object.freeze({ transaction, userId, previousGeneration, generation, operationId, kind }),
  );
  return receipt;
}

export type FirstPartyContinuationMutationKind =
  | 'password-set'
  | 'password-change'
  | 'provider-link'
  | 'provider-unlink';

/** A reset, deletion, administrative cutoff or signout cannot preserve a
 * requesting session. The caller's prepared operation must match exactly. */
export function requireFirstPartyContinuationMutationReceipt(
  transaction: CurrentStoreTransaction,
  userId: string,
  receipt: IdentityGenerationMutationReceipt,
  expected: { readonly operationId: string; readonly kind: FirstPartyContinuationMutationKind },
): Readonly<{ previousGeneration: number; generation: number }> {
  const generations = requireIdentityGenerationMutationReceipt(transaction, userId, receipt);
  const binding = generationReceipts.get(receipt);
  if (
    !binding ||
    binding.operationId !== expected.operationId ||
    binding.kind !== expected.kind ||
    !['password-set', 'password-change', 'provider-link', 'provider-unlink'].includes(binding.kind)
  ) {
    throw new Error('AUTH_IDENTITY_CONTINUATION_RECEIPT_INVALID');
  }
  return generations;
}

/** Object identity rejects serialized, copied or forged substitutes. */
export function requireIdentityGenerationMutationReceipt(
  transaction: CurrentStoreTransaction,
  userId: string,
  receipt: IdentityGenerationMutationReceipt,
): Readonly<{ previousGeneration: number; generation: number }> {
  const binding = typeof receipt === 'object' && receipt !== null ? generationReceipts.get(receipt) : undefined;
  if (!binding || binding.transaction !== transaction || binding.userId !== userId) {
    throw new Error('AUTH_IDENTITY_MUTATION_RECEIPT_INVALID');
  }
  return Object.freeze({ previousGeneration: binding.previousGeneration, generation: binding.generation });
}

export type CurrentSecurityMutationKind =
  | 'password-set'
  | 'password-change'
  | 'password-reset'
  | 'provider-link'
  | 'provider-unlink'
  | 'account-deletion'
  | 'admin-revocation'
  | 'legacy-signout';
export type CurrentRevocationDomain = 'first-party' | 'partner';
const revocationKinds: ReadonlySet<string> = new Set([
  'password-set',
  'password-change',
  'password-reset',
  'provider-link',
  'provider-unlink',
  'account-deletion',
  'admin-revocation',
  'legacy-signout',
]);

/**
 * Append to the SAME outer transaction as the real credential write/deletion.
 * All failures must abort that outer transaction. This helper alone is neither
 * a credential command nor a legacy-validator/issuer fence or outbox dispatcher.
 */
export async function recordCheckedSecurityMutation(
  transaction: CurrentStoreTransaction,
  options: ExpectedCurrentStoreAuthority & {
    readonly operationId: string;
    readonly userId: string;
    readonly expectedGeneration: number;
    readonly kind: CurrentSecurityMutationKind;
    readonly domains: readonly CurrentRevocationDomain[];
  },
) {
  const expected = captureExpectedAuthority(options);
  const { operationId, userId, expectedGeneration, kind } = options;
  const domains = [...options.domains];
  if (
    !operationId ||
    operationId !== operationId.trim() ||
    !userId ||
    userId !== userId.trim() ||
    !Number.isSafeInteger(expectedGeneration) ||
    expectedGeneration < 0 ||
    !revocationKinds.has(kind) ||
    domains.length !== (kind === 'legacy-signout' ? 1 : 2) ||
    !domains.includes('first-party') ||
    (kind !== 'legacy-signout' && !domains.includes('partner'))
  ) {
    throw new CurrentStoreFoundationError('INVALID_COMMAND');
  }
  const manifest = await lockEnforcedProjection(transaction, expected);
  // Every generation writer holds the climber's users row FOR UPDATE before the
  // cutoff row (section 4). Native issuance and refresh hold KEY SHARE on it and
  // read the generation after that lock, so this is what keeps a reset or
  // deletion from committing between their read and their refresh-row insert.
  // Re-entrant for callers that already hold it. A deletion has removed the row
  // in this transaction by now, which held the same lock, so nothing waits.
  await transaction.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
  const [previousOperation] = await transaction
    .select({ operationId: authSecurityMutationEvents.operationId })
    .from(authSecurityMutationEvents)
    .where(eq(authSecurityMutationEvents.operationId, operationId));
  // Never acknowledge a duplicate after a caller might have written a new
  // password. Even a matching operation ID aborts the whole caller transaction.
  if (previousOperation) {
    throw new CurrentStoreFoundationError('DUPLICATE_OPERATION');
  }
  await transaction
    .insert(authSubjectCutoffs)
    .values({ userId, generation: 0, revokedThrough: sql`clock_timestamp()`, lastOperationId: operationId })
    .onConflictDoNothing();
  const [previous] = await transaction
    .select()
    .from(authSubjectCutoffs)
    .where(eq(authSubjectCutoffs.userId, userId))
    .for('update');
  if (!previous || previous.generation !== expectedGeneration) {
    throw new CurrentStoreFoundationError('STALE_GENERATION');
  }
  if (previous.deletedAt) {
    throw new CurrentStoreFoundationError('SUBJECT_DELETED');
  }
  const [cutoff] = await transaction
    .update(authSubjectCutoffs)
    .set({
      generation: sql`${authSubjectCutoffs.generation} + 1`,
      revokedThrough: sql`greatest(${authSubjectCutoffs.revokedThrough}, clock_timestamp())`,
      lastOperationId: operationId,
      ...(kind === 'account-deletion' ? { deletedAt: sql`clock_timestamp()` } : {}),
    })
    .where(and(eq(authSubjectCutoffs.userId, userId), eq(authSubjectCutoffs.generation, expectedGeneration)))
    .returning();
  if (!cutoff) {
    throw new CurrentStoreFoundationError('STALE_GENERATION');
  }
  const [event] = await transaction
    .insert(authSecurityMutationEvents)
    .values({
      operationId,
      userId,
      generation: cutoff.generation,
      previousGeneration: expectedGeneration,
      kind,
      domains,
      revokedThrough: cutoff.revokedThrough,
      writerEpoch: manifest.writerEpoch,
      projectionId: manifest.projectionId,
      payloadVersion: 1,
    })
    .returning();
  if (!event) {
    throw new CurrentStoreFoundationError('RESERVATION_INCONSISTENT');
  }
  // Keep only a keyed digest of the deleted address (decision 1, epic #6975). A
  // group the account shared stays blocked and never elects a surviving owner.
  if (kind === 'admin-revocation' || kind === 'provider-link' || kind === 'provider-unlink') {
    // Partner admission uses its own connection generations, not this cutoff.
    // Reuse the same transaction-safe primitive the credential trigger calls.
    await transaction.execute(sql`SELECT public.partner_revoke_user(${userId})`);
  }
  if (kind === 'account-deletion') {
    await retireDeletedSubjectEmails(transaction, userId);
  }
  const result = { cutoff, event };
  Object.defineProperty(result, 'identityGenerationReceipt', {
    value: mintGenerationReceipt(transaction, userId, expectedGeneration, cutoff.generation, operationId, kind),
    enumerable: false,
    writable: false,
    configurable: false,
  });
  return result as typeof result & { readonly identityGenerationReceipt: IdentityGenerationMutationReceipt };
}
