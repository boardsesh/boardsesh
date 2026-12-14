import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { NextRequest } from 'next/server';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, expect, vi } from 'vite-plus/test';
import { AUTH_PROTOCOL_VERSION, REGISTRATION_COMMAND_PATHS, type RegisterReply } from '@boardsesh/auth-protocol';
import { authEmailProjection, authEmailVerificationTokens } from '@boardsesh/db/schema/auth';
import {
  createCredentialWriterEnvironment,
  ownedCredentialProofUrl,
} from '../../backend/src/auth/authority/__tests__/fixtures/credential-writer-environment';
import { closeCredentialDatabase } from '../../backend/src/auth/credential-database';
import { lockAuthorityGateExclusively } from '../../backend/src/auth/current-store/foundation-context';
import { emailVerificationTokenHash } from '../../backend/src/auth/current-store/verification-receipts';
import { handleCurrentStoreRegistration } from '../../backend/src/handlers/current-store-registration';
import { handleCurrentStoreWebAuth } from '../../backend/src/handlers/current-store-web-auth';
import { handleNativeAuthRegister, __resetNativeAuthStateForTests } from '../../backend/src/handlers/native-auth';
import { resetAllRateLimits } from '../../backend/src/utils/rate-limiter';
import { GET as verifyPublic } from '../app/api/auth/verify-email/route';

const effects = vi.hoisted(() => ({
  mail: vi.fn(),
  sql: vi.fn(),
  afterHash: undefined as (() => Promise<void>) | undefined,
}));
export { effects };
vi.mock('server-only', () => ({}));
vi.mock('@boardsesh/email', () => ({ sendVerificationEmail: effects.mail }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/app/lib/db/db', () => ({
  getDb: () => {
    effects.sql();
    throw new Error('WEB_IDENTITY_DATABASE_UNAVAILABLE');
  },
}));
vi.mock('../../backend/src/db/client', () => ({
  db: new Proxy(
    {},
    {
      get: () => {
        throw new Error('CONTENT_DATABASE_UNAVAILABLE');
      },
    },
  ),
}));
vi.mock('bcryptjs', async (original) => {
  const actual = await original<typeof import('bcryptjs')>();
  return {
    ...actual,
    hash: async (password: string, cost: number) => {
      const passwordHash = await actual.hash(password, cost);
      await effects.afterHash?.();
      return passwordHash;
    },
  };
});

const rpcSecret = 'owned-registration-private-rpc-secret-6975';
const password = 'owned registration password';
export const copyName = `epic6975_identity_import_${randomUUID().replaceAll('-', '')}`;
export let admin: postgres.Sql;
export let environment: Awaited<ReturnType<typeof createCredentialWriterEnvironment>>;
let nativePool: postgres.Sql;
export let nativeDatabase: ReturnType<typeof drizzle>;
let server: Server;
let origin = '';
let publicSequence = 0;
let dropReply = false;
const sockets = new Set<import('node:net').Socket>();

export function barrier() {
  let resolve = () => {};
  const promise = new Promise<void>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}
export async function bounded(promise: Promise<unknown>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Owned registration barrier deadline')), 4000);
      }),
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}
export async function waitForLock(application: string) {
  for (let attempt = 0; attempt < 150; attempt++) {
    const [record] = await admin<{ waiting: boolean }[]>`SELECT EXISTS(
      SELECT 1 FROM pg_stat_activity WHERE datname=${copyName} AND application_name=${application} AND wait_event_type='Lock') AS waiting`;
    if (record?.waiting) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error('Owned registration lock was not observed');
}
export function publicRequest(path: string, payload?: unknown) {
  return new NextRequest(`http://localhost:3000${path}`, {
    ...(payload === undefined ? {} : { method: 'POST', body: JSON.stringify(payload) }),
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': `192.0.2.${(++publicSequence % 250) + 1}`,
      Cookie: 'next-auth.session-token=untouched-login',
    },
  });
}
export function registration(email = `Climber.${randomUUID()}@Example.test`) {
  return { email, password };
}
export async function privateCommand(operation: keyof typeof REGISTRATION_COMMAND_PATHS, payload: unknown) {
  const command = {
    protocolVersion: AUTH_PROTOCOL_VERSION,
    operation,
    requestId: randomUUID(),
    issuedAt: Date.now(),
    payload,
  };
  const response = await fetch(`${origin}${REGISTRATION_COMMAND_PATHS[operation]}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${rpcSecret}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  });
  return { response, body: (await response.json()) as RegisterReply };
}
export async function registered(email?: string) {
  const result = await privateCommand('register', registration(email));
  expect(result.response.status).toBe(201);
  if (result.body.outcome !== 'created' || !result.body.requiresVerification) {
    throw new Error('No owned verification proof');
  }
  return result.body;
}
export async function verify(token: string, hint = 'wrong-query@example.test') {
  return verifyPublic(publicRequest(`/api/auth/verify-email?token=${encodeURIComponent(token)}&email=${hint}`));
}
export async function storedReceipt(token: string) {
  const [receipt] = await environment.ownerDatabase
    .select()
    .from(authEmailVerificationTokens)
    .where(eq(authEmailVerificationTokens.tokenHash, emailVerificationTokenHash(token)));
  if (!receipt) {
    throw new Error('Owned verification receipt missing');
  }
  return receipt;
}
export async function nativeRegister(email: string) {
  return fetch(`${origin}/auth/native/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `192.0.2.${(++publicSequence % 250) + 1}` },
    body: JSON.stringify(registration(email)),
  });
}
export async function enforce(authority: 'current-store' | 'better-auth' = 'current-store') {
  await environment.ownerDatabase.transaction(async (transaction) => {
    await lockAuthorityGateExclusively(transaction);
    await transaction.update(authEmailProjection).set({ phase: 'enforced', writerAuthority: authority });
  });
}

export function dropNextReply() {
  dropReply = true;
}

export function useRegistrationFixture() {
  beforeAll(async () => {
    const target = ownedCredentialProofUrl();
    const templateName = target.pathname.slice(1);
    target.pathname = '/postgres';
    admin = postgres(target.toString(), { max: 3, onnotice: () => {} });
    await admin.unsafe(`CREATE DATABASE "${copyName}" TEMPLATE "${templateName}"`);
    environment = await createCredentialWriterEnvironment('private-registration-v1', { copyDatabase: copyName });
    target.pathname = `/${copyName}`;
    nativePool = postgres(target.toString(), {
      max: 3,
      onnotice: () => {},
      connection: { application_name: 'owned-registration-native' },
    });
    nativeDatabase = drizzle(nativePool);
    server = createServer((request, response) => {
      if (dropReply) {
        dropReply = false;
        response.end = (() => {
          response.destroy();
          return response;
        }) as typeof response.end;
      }
      const dispatch = () => {
        if (request.url === '/auth/native/register') {
          return handleNativeAuthRegister(request, response, nativeDatabase);
        }
        if (request.url?.startsWith('/api/internal/auth/current-store/registration/v1/')) {
          return handleCurrentStoreRegistration(request, response);
        }
        return handleCurrentStoreWebAuth(request, response);
      };
      void dispatch().catch(() => {
        if (!response.headersSent) {
          response.writeHead(500);
        }
        response.end();
      });
    });
    server.on('connection', (socket) => {
      sockets.add(socket);
      socket.once('close', () => sockets.delete(socket));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Owned registration HTTP binding failed');
    }
    origin = `http://127.0.0.1:${address.port}`;
  });
  beforeEach(async () => {
    await closeCredentialDatabase();
    await environment.owner`DELETE FROM public.users`;
    await environment.owner.unsafe(
      'TRUNCATE auth_email_projection, auth_email_verification_state, auth_subject_cutoffs, "verificationTokens" CASCADE',
    );
    for (const [name, content] of Object.entries({
      DATABASE_URL: environment.legacyUrl,
      AUTH_IDENTITY_DATABASE_URL: environment.writerUrl,
      AUTH_IDENTITY_DATABASE_CONTRACT: 'private-registration-v1',
      CURRENT_STORE_WEB_AUTH_MODE: 'legacy',
      CURRENT_STORE_AUTH_BACKEND_ORIGIN: origin,
      CURRENT_STORE_AUTH_RPC_SECRET: rpcSecret,
      NEXTAUTH_SECRET: 'owned-registration-native-jwt-secret',
      NEXTAUTH_URL: '',
      BASE_URL: '',
      NODE_ENV: 'test',
      DEBUG_SQL: 'false',
      EMAIL_VERIFICATION_ENABLED: 'true',
      AUTH_IDENTITY_MIRROR: 'off',
      CURRENT_STORE_NATIVE_REGISTRATION_MODE: 'legacy',
      AUTH_NATIVE_REVOCATION_MODE: 'legacy',
    })) {
      vi.stubEnv(name, content);
    }
    effects.mail.mockReset().mockResolvedValue(undefined);
    effects.sql.mockClear();
    effects.afterHash = undefined;
    dropReply = false;
    resetAllRateLimits();
    __resetNativeAuthStateForTests();
  });
  afterEach(async () => {
    effects.afterHash = undefined;
    await closeCredentialDatabase();
    vi.unstubAllEnvs();
  });
  afterAll(async () => {
    for (const socket of sockets) {
      socket.destroy();
    }
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await nativePool?.end();
    await environment?.close();
    if (admin) {
      await admin.unsafe(`DROP DATABASE IF EXISTS "${copyName}"`);
      await admin.end();
    }
  });
}
