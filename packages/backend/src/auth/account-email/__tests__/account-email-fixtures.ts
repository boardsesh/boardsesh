import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { hash } from 'bcryptjs';
import { afterAll, beforeAll, vi } from 'vite-plus/test';
import { recordAccountEmailProof } from '@boardsesh/db/queries/account-email';
import { users, userCredentials } from '@boardsesh/db/schema/auth';
import { db } from '../../../db/client';
import { handleNativeAuthRegister, handleNativeAuthCredentials } from '../../../handlers/native-auth';
import { accountEmailEndpoints } from '../../../handlers/account-email';
import { issueAccountEmail } from '../requests';

export const password = 'chalkbag-password';
export const address = () => randomUUID() + '@example.com';
let server: Server;
let base: string;
beforeAll(async () => {
  server = createServer((request, response) => {
    if (request.url === '/auth/native/register') {
      void handleNativeAuthRegister(request, response);
    } else if (request.url === '/auth/native/credentials') {
      void handleNativeAuthCredentials(request, response);
    } else {
      const endpoint = accountEmailEndpoints.find(([path]) => path === request.url);
      if (endpoint) {
        void endpoint[1](request, response);
      } else {
        response.writeHead(404).end();
      }
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const bound = server.address();
  if (!bound || typeof bound === 'string') {
    throw new Error('No test server');
  }
  base = 'http://127.0.0.1:' + bound.port;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

export async function post(body: Record<string, unknown>, path = '/auth/account-email', bearer?: string) {
  const res = await fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}) },
    body: JSON.stringify(body),
  });
  const json: unknown = await res.json();
  return { code: res.status, body: json };
}

export async function fixture(verified = false) {
  const id = randomUUID();
  const email = address();
  const passwordHash = await hash(password, 4);
  const [user] = await db.insert(users).values({ id, email, emailVerified: new Date() }).returning();
  await db.insert(userCredentials).values({ userId: id, passwordHash });
  if (verified) {
    await db.transaction((tx) => recordAccountEmailProof(tx, id, email, 'confirmation'));
  }
  const change = (newEmail = address(), actorId?: string) =>
    issueAccountEmail(db, {
      purpose: 'change',
      email,
      locale: 'en',
      newEmail,
      actorId,
      password: { userId: id, generation: 0, createdAt: user.createdAt, passwordHash },
    });
  return { id, email, change };
}

export async function optionalLogin() {
  vi.stubEnv('ACCOUNT_EMAIL_VERIFICATION', 'optional');
  const { id, email } = await fixture();
  const { code, body } = await post({ email, password }, '/auth/native/credentials');
  if (code !== 200 || !body || typeof body !== 'object' || !('jwt' in body) || typeof body.jwt !== 'string') {
    throw new Error('Expected an optional-mode session');
  }
  const bearer = body.jwt;
  const request = (payload: Record<string, unknown>) => post(payload, '/auth/account-email', bearer);
  return { id, email, request };
}
