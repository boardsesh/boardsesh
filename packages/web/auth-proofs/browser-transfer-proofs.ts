import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vite-plus/test';
import type { WebCredentialProof } from '@boardsesh/auth-protocol';
import { users, verificationTokens, authEmailProjection } from '@boardsesh/db/schema';
import type { createEnvironment } from '../../backend/src/auth/authority/__tests__/environment';
import { recordSecurityMutation } from '../../backend/src/auth/current-store/security-mutations';
import { lockEnforcedProjection } from '../../backend/src/auth/current-store/foundation-context';
import { readFirstPartySession } from '../../backend/src/auth/authority/session-reader';
import * as mountedAuthRoute from '../app/api/auth/[...nextauth]/route';
import { issueNativeOAuthTransferToken, nativeOAuthTransferSpentMarker } from '../app/lib/auth/native-oauth-transfer';
import { CookieJar, callRoute } from './route-harness';
import type { TransferControls } from './credential-proof-server';

type TransferProofFixture = {
  getDatabase: () => Awaited<ReturnType<typeof createEnvironment>>['database'];
  signIn: () => Promise<{ id: string; proof: WebCredentialProof }>;
  secret: string;
  holder: TransferControls;
  authority: Parameters<typeof lockEnforcedProjection>[1];
  decodeCookie: (cookie: string) => Promise<unknown>;
};

// Use the enclosing credential proof's owned server and transaction authority.
export function registerTransferProofs({
  getDatabase,
  signIn,
  secret,
  holder,
  authority,
  decodeCookie,
}: TransferProofFixture) {
  describe('actual private transfer HTTP and mounted App Router publication', () => {
    async function publish(transferToken: string) {
      const jar = new CookieJar();
      const csrf = await callRoute(mountedAuthRoute, '/api/auth/csrf');
      jar.apply(csrf);
      const { csrfToken } = (await csrf.json()) as { csrfToken: string };
      const response = await callRoute(mountedAuthRoute, '/api/auth/callback/native-oauth', {
        cookie: jar.header(),
        form: { transferToken, csrfToken, json: 'true', callbackUrl: 'http://localhost:3000/' },
      });
      jar.apply(response);
      const cookie = jar.get('next-auth.session-token');
      return { response, cookie, claims: cookie ? await decodeCookie(cookie) : null };
    }
    async function markerRows(transferToken: string) {
      const marker = nativeOAuthTransferSpentMarker(transferToken);
      if (!marker) {
        throw new Error('Synthetic signed transfer marker unavailable');
      }
      return getDatabase()
        .select()
        .from(verificationTokens)
        .where(eq(verificationTokens.identifier, marker.identifier));
    }
    it('publishes a legacy browser transfer through the pre-enforcement backend, once', async () => {
      const userId = randomUUID();
      await getDatabase()
        .insert(users)
        .values({ id: userId, email: `transfer-${userId}@example.test` });
      const proof = {
        version: 1 as const,
        userId,
        authSessionId: randomUUID(),
        generation: 0,
        authenticatedAt: null,
        linkGuarded: false,
        requiresAccountCutoff: true as const,
      };
      const transfer = issueNativeOAuthTransferToken({ userId, nextPath: '/', credentialProof: proof });
      vi.stubEnv('CURRENT_STORE_WEB_AUTH_MODE', 'legacy');
      vi.stubEnv('CURRENT_STORE_WEB_CREDENTIAL_PROOF_MODE', 'off');
      await getDatabase()
        .update(authEmailProjection)
        .set({ phase: 'prepared' })
        .where(eq(authEmailProjection.projectionId, authority.expectedProjectionId));
      try {
        const { response, cookie, claims } = await publish(transfer);
        expect(response.status).toBe(200);
        expect(cookie).toBeTruthy();
        expect(claims).toMatchObject({ sub: userId, gen: 0, authSessionId: proof.authSessionId, legacy_no_sid: true });
        expect(claims).not.toHaveProperty('auth_time');
        expect(await markerRows(transfer)).toHaveLength(1);
        const replay = await publish(transfer);
        expect(replay.response.status).toBe(401);
        expect(replay.cookie).toBeUndefined();
        expect(holder.nativeTransferRequests).toBe(2);
      } finally {
        await getDatabase()
          .update(authEmailProjection)
          .set({ phase: 'enforced' })
          .where(eq(authEmailProjection.projectionId, authority.expectedProjectionId));
      }
    });
    it.each([true, false])(
      'publishes the exact source proof through real HTTP with unknown age=%s',
      async (unknownAge) => {
        const accepted = await signIn();
        const source = {
          ...accepted.proof,
          authenticatedAt: unknownAge ? null : new Date(Date.now() - 3_600_000).toISOString(),
          linkGuarded: !unknownAge,
          requiresAccountCutoff: true as const,
        };
        const transferToken = issueNativeOAuthTransferToken({
          userId: accepted.id,
          nextPath: '/',
          credentialProof: source,
        });
        const { response, cookie, claims } = await publish(transferToken);
        expect(response.status).toBe(200);
        expect(holder.nativeTransferRequests).toBe(1);
        expect(claims).toMatchObject({
          sub: accepted.id,
          authSessionId: source.authSessionId,
          gen: source.generation,
          legacy_no_sid: true,
        });
        if (unknownAge) {
          expect(claims).not.toHaveProperty('auth_time');
          expect(claims).not.toHaveProperty('link_guarded');
        } else {
          expect(claims).toMatchObject({
            auth_time: Math.floor(Date.parse(source.authenticatedAt!) / 1000),
            link_guarded: true,
          });
        }
        if (!cookie) {
          throw new Error('Mounted route did not publish its accepted cookie');
        }
        expect(
          (await readFirstPartySession(getDatabase(), { kind: 'legacy-jwe', credential: cookie, secret })).status,
        ).toBe('admitted');
        expect(await markerRows(transferToken)).toHaveLength(1);
      },
    );
    it('refuses a stale signed generation after reset without publishing a cookie', async () => {
      const accepted = await signIn();
      const transferToken = issueNativeOAuthTransferToken({
        userId: accepted.id,
        nextPath: '/',
        credentialProof: accepted.proof,
      });
      await getDatabase().transaction(async (transaction) => {
        await lockEnforcedProjection(transaction, authority);
        await transaction.select().from(users).where(eq(users.id, accepted.id)).for('update');
        await recordSecurityMutation(transaction, {
          ...authority,
          userId: accepted.id,
          operationId: randomUUID(),
          expectedGeneration: 0,
          kind: 'password-reset',
          domains: ['first-party', 'partner'],
        });
      });
      const { response, cookie } = await publish(transferToken);
      expect(response.status).toBe(401);
      expect(cookie).toBeUndefined();
      expect(response.headers.getSetCookie()).toEqual([]);
      expect(holder.nativeTransferRequests).toBe(1);
      expect(await markerRows(transferToken)).toHaveLength(1);
    });
    it('keeps an injected transaction failure retryable over real HTTP without a cookie or legacy fallback', async () => {
      const accepted = await signIn();
      const transferToken = issueNativeOAuthTransferToken({
        userId: accepted.id,
        nextPath: '/',
        credentialProof: accepted.proof,
      });
      holder.nativeTransferUnavailable = true;
      const { response, cookie } = await publish(transferToken);
      expect(response.status).toBe(503);
      expect(cookie).toBeUndefined();
      expect(response.headers.getSetCookie()).toEqual([]);
      expect(holder.nativeTransferRequests).toBe(1);
      expect(await markerRows(transferToken)).toEqual([]);
      holder.nativeTransferUnavailable = false;
      expect((await publish(transferToken)).response.status).toBe(200);
    });
    it('keeps another owner signing in after repeated public replays exhaust the first owner budget', async () => {
      const first = await signIn();
      const second = await signIn();
      const transferToken = issueNativeOAuthTransferToken({
        userId: first.id,
        nextPath: '/',
        credentialProof: first.proof,
      });
      const secondToken = issueNativeOAuthTransferToken({
        userId: second.id,
        nextPath: '/',
        credentialProof: second.proof,
      });
      const jar = new CookieJar();
      const csrf = await callRoute(mountedAuthRoute, '/api/auth/csrf');
      jar.apply(csrf);
      const { csrfToken } = (await csrf.json()) as { csrfToken: string };
      const proxy = (token: string) =>
        callRoute(mountedAuthRoute, '/api/auth/callback/native-oauth', {
          cookie: jar.header(),
          form: { transferToken: token, csrfToken, json: 'true', callbackUrl: 'http://localhost:3000/' },
        });
      expect((await proxy(transferToken)).status).toBe(200);
      for (let replay = 1; replay < 180; replay += 1) {
        expect((await proxy(transferToken)).status).toBe(401);
      }
      const target = await proxy(secondToken);
      expect(target.status).toBe(200);
      const differentTokenSameOwner = issueNativeOAuthTransferToken({
        userId: first.id,
        nextPath: '/settings',
        credentialProof: first.proof,
      });
      expect((await proxy(differentTokenSameOwner)).status).toBe(503);
      expect(await markerRows(differentTokenSameOwner)).toEqual([]);
      expect(holder.nativeTransferRequests).toBe(182);
    });
    it('keeps a committed claim terminal when its actual HTTP reply is lost', async () => {
      const accepted = await signIn();
      const transferToken = issueNativeOAuthTransferToken({
        userId: accepted.id,
        nextPath: '/',
        credentialProof: accepted.proof,
      });
      holder.dropNativeTransferReply = true;
      const { response, cookie } = await publish(transferToken);
      expect(response.status).toBe(503);
      expect(cookie).toBeUndefined();
      expect(response.headers.getSetCookie()).toEqual([]);
      expect(holder.nativeTransferRequests).toBe(1);
      expect(await markerRows(transferToken)).toHaveLength(1);
      expect((await publish(transferToken)).response.status).toBe(401);
      expect(await markerRows(transferToken)).toHaveLength(1);
    });
  });
}
