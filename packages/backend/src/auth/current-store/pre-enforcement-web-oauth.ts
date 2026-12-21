import { randomUUID } from 'node:crypto';
import { type DbInstance } from '@boardsesh/db/client';
import { accountEmailProofsEnabled, recordAccountEmailProof } from '@boardsesh/db/queries/account-email';
import { normalizeAccountEmail } from '../normalize-email';
import { accounts, authWebOAuthIntents, userProfiles, users } from '@boardsesh/db/schema/auth';
import { and, eq } from 'drizzle-orm';
import {
  type PreEnforcementWebOAuthCommand,
  type PreEnforcementWebOAuthReply,
  preEnforcementWebOAuthReplySchema,
  WEB_OAUTH_PROTOCOL_VERSION,
} from '@boardsesh/auth-protocol';
import { readFirstPartySession, type FirstPartySession } from '../authority/session-reader';
import { identityMirrorMode } from '../authority/mirror-configuration';
import { assertFresh, transactionSettings } from './command-context';
import {
  lockEmailKeyForCreation,
  lockProviderSubject,
  lockSubjectRow,
  type CurrentStoreTransaction,
} from './foundation-context';
import { parseCurrentStoreRegistrationEmail } from './password-identity';
import { capturePreEnforcementContext, revalidatePreEnforcementContext } from './pre-enforcement-context';
import { registrationEmailHolders } from './registration-context';
import { issueVerifiedWebCredentialProof } from './web-credential-proof';
import { readLockedWebSubjectState } from './web-credential-state';
import { webOAuthActorStillValid } from './web-oauth-actor';
import {
  actorGeneration,
  captureActor,
  claim,
  consumeWebOAuthIntent,
  denied,
  digest,
  insertWebOAuthIntent,
  nowMilliseconds,
} from './web-oauth-flow';

type Resolve = Extract<PreEnforcementWebOAuthCommand, { operation: 'resolve' }>;

async function resolveIdentity(
  transaction: CurrentStoreTransaction,
  command: Resolve,
  session: FirstPartySession | null,
): Promise<PreEnforcementWebOAuthReply> {
  const { requestId } = command;
  const { provider, subject, email, emailVerified, name, image } = command.payload;
  if (
    !subject.trim() ||
    [subject, email, name, image].some(
      (field) => typeof field === 'string' && Buffer.from(field).toString('utf8') !== field,
    )
  ) {
    return denied('resolve', requestId);
  }
  const subjectKey = and(eq(accounts.provider, provider), eq(accounts.providerAccountId, subject));
  const [observed] = await transaction.select({ id: accounts.userId }).from(accounts).where(subjectKey);
  const required = accountEmailProofsEnabled();
  let createdUser = false;
  let user: typeof users.$inferSelect;
  if (observed) {
    // A legacy cookie is only a negative binding. A different owner's subject
    // cannot replace its credential via this identity-only callback.
    if (session && session.userId !== observed.id) {
      return denied('resolve', requestId);
    }
    const owner = await lockSubjectRow(transaction, observed.id);
    const [linked] = await transaction.select({ id: accounts.userId }).from(accounts).where(subjectKey).for('update');
    if (!owner || linked?.id !== observed.id) {
      return denied('resolve', requestId);
    }
    user = owner;
  } else {
    if (session) {
      return denied('resolve', requestId, 'link_required');
    }
    const parsed = parseCurrentStoreRegistrationEmail(email);
    if (!parsed.ok) {
      return denied('resolve', requestId, 'email_required');
    }
    if (!emailVerified) {
      return denied('resolve', requestId);
    }
    await lockEmailKeyForCreation(transaction, parsed.email);
    const holders = await registrationEmailHolders(transaction, parsed.email);
    if (holders.length > 1 || (!required && holders.length === 1)) {
      return denied('resolve', requestId, 'email_conflict');
    }
    if (holders.length === 1) {
      const owner = await lockSubjectRow(transaction, holders[0].id);
      if (!owner || normalizeAccountEmail(owner.email) !== parsed.email) {
        return denied('resolve', requestId, 'email_conflict');
      }
      user = owner;
    } else {
      const [created] = await transaction
        .insert(users)
        .values({ id: randomUUID(), email: parsed.email, emailVerified: null, name, image })
        .returning();
      if (!created) {
        throw new Error('Web provider identity unavailable');
      }
      user = created;
      createdUser = true;
      await transaction.insert(userProfiles).values({ userId: user.id });
    }
    // A pre-rollout writer can still race the absence read. On any conflict
    // PostgreSQL rolls back the entire command including the new user/profile.
    await transaction.insert(accounts).values({ userId: user.id, type: 'oauth', provider, providerAccountId: subject });
  }
  const state = await readLockedWebSubjectState(transaction, user.id);
  if (!state) {
    if (!observed) {
      throw new Error('New provider identity unavailable');
    }
    return denied('resolve', requestId);
  }
  if (required && emailVerified && email && normalizeAccountEmail(email) === normalizeAccountEmail(user.email)) {
    if (!(await recordAccountEmailProof(transaction, user.id, email, provider))) {
      throw new Error('Provider account email changed');
    }
    user = await lockSubjectRow(transaction, user.id);
  }
  const proof = await issueVerifiedWebCredentialProof(transaction, user.id, state.generation, session?.authSessionId);
  return preEnforcementWebOAuthReplySchema.parse({
    webOAuthProtocolVersion: WEB_OAUTH_PROTOCOL_VERSION,
    operation: 'resolve',
    requestId,
    outcome: 'resolved',
    // An ordinary Google or Apple callback doesn't prove the authentication time.
    credentialProof: {
      ...proof,
      authenticatedAt: session?.authenticatedAt?.toISOString() ?? null,
      linkGuarded: session?.linkGuarded ?? false,
      ...(session?.requiresAccountCutoff ? { requiresAccountCutoff: true } : {}),
    },
    createdUser,
    account: { provider, providerAccountId: subject },
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      image: user.image,
      emailVerified: user.emailVerified?.toISOString() ?? null,
      createdAt: user.createdAt.toISOString(),
    },
  });
}

/** Trusted OAuth web delegate only. Identity, nonce, and intent commit together;
 * this family never updates a session, reservation, or canonical identity. */
export async function runPreEnforcementWebOAuth(
  database: DbInstance,
  nextAuthSecret: string,
  input: PreEnforcementWebOAuthCommand,
): Promise<PreEnforcementWebOAuthReply> {
  if (identityMirrorMode() !== 'off') {
    throw new Error('Pre-enforcement OAuth requires mirroring off');
  }
  const command = structuredClone(input);
  const { operation, requestId, issuedAt } = command;
  const refuse = (code: 'identity_unavailable' | 'replayed' = 'identity_unavailable') =>
    operation === 'intent' ? denied('intent', requestId, code) : denied('resolve', requestId, code);
  const { provider, flow, actorCookie } = command.payload;
  const captured = await captureActor(actorCookie, nextAuthSecret);
  const intentHash = digest(['pre-enforcement-web-oauth-intent-v1', provider, flow]);
  return database.transaction(async (transaction) => {
    await transactionSettings(transaction);
    const context = await capturePreEnforcementContext(transaction);
    let expiresAt: number | undefined;
    let actorExpiresAt: number | undefined;
    const execute = async (): Promise<PreEnforcementWebOAuthReply> => {
      if (!(await claim(transaction, command))) {
        return refuse('replayed');
      }
      if (!captured.valid || !webOAuthActorStillValid(captured.actor)) {
        return refuse();
      }
      if (command.operation === 'resolve') {
        await lockProviderSubject(transaction, provider, command.payload.subject);
      }
      const actor = await actorGeneration(transaction, captured.actor);
      if (!actor.valid) {
        return refuse();
      }
      let session: FirstPartySession | null = null;
      if (captured.actor && actorCookie !== null) {
        const admitted = await readFirstPartySession(
          transaction,
          { kind: 'legacy-jwe', credential: actorCookie, secret: nextAuthSecret },
          new Date(await nowMilliseconds(transaction)),
          (userId) => readLockedWebSubjectState(transaction, userId),
        );
        if (admitted.status === 'unavailable') {
          throw new Error('Web actor unavailable');
        }
        if (
          admitted.status !== 'admitted' ||
          admitted.session.userId !== captured.actor.userId ||
          admitted.session.generation !== actor.generation
        ) {
          return refuse();
        }
        session = admitted.session;
        actorExpiresAt = session.expiresAt.getTime();
      }
      if (command.operation === 'intent') {
        return insertWebOAuthIntent(
          transaction,
          { provider, flow, requestId },
          intentHash,
          captured.actor,
          actor.generation,
        );
      }
      const [intent] = await transaction
        .select()
        .from(authWebOAuthIntents)
        .where(eq(authWebOAuthIntents.intentHash, intentHash))
        .for('update');
      if (
        !intent ||
        intent.consumedAt ||
        intent.provider !== provider ||
        intent.flowHash !== flow ||
        intent.actorUserId !== (captured.actor?.userId ?? null) ||
        intent.actorLineageHash !== (captured.actor?.lineageHash ?? null) ||
        intent.actorObservedGeneration !== actor.generation ||
        !(await consumeWebOAuthIntent(transaction, intentHash))
      ) {
        return refuse();
      }
      expiresAt = intent.expiresAt.getTime();
      return resolveIdentity(transaction, command, session);
    };
    const result = await execute();
    await revalidatePreEnforcementContext(transaction, context);
    const now = await nowMilliseconds(transaction);
    assertFresh(Date.parse(issuedAt));
    if (
      !webOAuthActorStillValid(captured.actor) ||
      (expiresAt !== undefined && now >= expiresAt) ||
      (actorExpiresAt !== undefined && actorExpiresAt <= now)
    ) {
      throw new Error('OAuth command expired before commit');
    }
    return result;
  });
}
