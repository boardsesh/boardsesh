import { Readable } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  MoonBoardVerificationRejected,
  MoonBoardVerificationUnavailable,
} from '../services/moonboard-migration-verifier';
import { RateLimitError } from '../utils/rate-limiter';
import { MoonBoardCredentialKeyUnavailable } from '../services/moonboard-credential-key';
const { service, validate } = vi.hoisted(() => ({
  service: { link: vi.fn(), request: vi.fn(), status: vi.fn(), cancel: vi.fn(), disconnect: vi.fn() },
  validate: vi.fn(),
}));
vi.mock('../services/moonboard-migration', () => ({ moonBoardMigrationService: service }));
vi.mock('../handlers/auth-admission', () => ({ validateHttpAuthToken: validate }));
import { handleMoonBoardMigration } from '../handlers/moonboard-migration';

function request(operation: string, method: string, body = '', authenticated = true) {
  return Object.assign(Readable.from(body ? [body] : []), {
    url: `/api/moonboard-migration/${operation}`,
    method,
    headers: authenticated ? { authorization: 'Bearer session' } : {},
  });
}
function response() {
  return {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: '',
    setHeader(name: string, value: string) {
      this.headers[name.toLowerCase()] = value;
    },
    writeHead(status: number, headers: Record<string, string> = {}) {
      this.statusCode = status;
      for (const [key, value] of Object.entries(headers)) {
        this.headers[key.toLowerCase()] = value;
      }
    },
    end(body = '') {
      this.body += body;
    },
  };
}
async function run(operation: string, method: string, body = '', authenticated = true) {
  const res = response();
  await handleMoonBoardMigration(request(operation, method, body, authenticated) as never, res as never);
  return res;
}
beforeEach(() => {
  vi.clearAllMocks();
  validate.mockResolvedValue({ available: true, auth: { userId: 'principal' } });
  for (const fn of Object.values(service)) {
    fn.mockResolvedValue({ linked: true, import: null });
  }
});
describe('explicit MoonBoard migration admission', () => {
  it('authenticates every operation and never calls services for missing credentials', async () => {
    for (const [operation, method] of [
      ['account', 'POST'],
      ['account', 'DELETE'],
      ['request', 'POST'],
      ['status', 'GET'],
      ['cancel', 'POST'],
    ]) {
      expect((await run(operation!, method!, '', false)).statusCode).toBe(401);
    }
    for (const fn of Object.values(service)) {
      expect(fn).not.toHaveBeenCalled();
    }
  });
  it('preserves unavailable admission and rejects invalid sessions', async () => {
    validate.mockImplementation(async (_token, res) => {
      res.writeHead(503);
      res.end();
      return { available: false };
    });
    expect((await run('request', 'POST')).statusCode).toBe(503);
    validate.mockResolvedValue({ available: true, auth: null });
    expect((await run('request', 'POST')).statusCode).toBe(401);
    expect(service.request).not.toHaveBeenCalled();
  });
  it('links only username/password under bearer identity; rejects client account IDs, tokens and user IDs', async () => {
    expect((await run('account', 'POST', JSON.stringify({ username: 'name', password: 'secret' }))).statusCode).toBe(
      200,
    );
    expect(service.link).toHaveBeenCalledWith('principal', 'name', 'secret');
    for (const key of ['userId', 'accountId', 'token', 'databaseUrl']) {
      expect(
        (await run('account', 'POST', JSON.stringify({ username: 'name', password: 'secret', [key]: 'attacker' })))
          .statusCode,
      ).toBe(400);
    }
    expect(service.link).toHaveBeenCalledTimes(1);
    expect(service.request).not.toHaveBeenCalled();
  });
  it('requires separate empty explicit consent and uses principal for request, cancel, status and disconnect', async () => {
    expect((await run('request', 'POST', '{"userId":"other"}')).statusCode).toBe(400);
    for (const [operation, method, fn] of [
      ['request', 'POST', service.request],
      ['cancel', 'POST', service.cancel],
      ['status', 'GET', service.status],
      ['account', 'DELETE', service.disconnect],
    ] as const) {
      const res = await run(operation, method, '{}');
      expect(res.statusCode).toBe(200);
      expect(fn).toHaveBeenCalledWith('principal');
      expect(res.headers['cache-control']).toBe('no-store');
    }
  });
  it('bounds bodies and rejects malformed JSON, query parameters and unsupported methods', async () => {
    expect((await run('account', 'POST', 'x'.repeat(4097))).statusCode).toBe(413);
    expect((await run('account', 'POST', '{')).statusCode).toBe(400);
    expect((await run('request?userId=other', 'POST', '{}')).statusCode).toBe(400);
    expect((await run('request', 'GET')).statusCode).toBe(405);
    for (const fn of Object.values(service)) {
      expect(fn).not.toHaveBeenCalled();
    }
  });
  it('sanitizes all provider and SQL errors and provides safe retry responses', async () => {
    const failures = [
      [new Error('password=private token=private response=source-private'), 500],
      [new MoonBoardVerificationRejected(), 422],
      [new MoonBoardVerificationUnavailable(), 503],
      [new RateLimitError(60), 429],
    ] as const;
    for (const [error, status] of failures) {
      service.link.mockRejectedValueOnce(error);
      const res = await run('account', 'POST', '{"username":"name","password":"secret"}');
      expect(res.statusCode).toBe(status);
      expect(res.body).not.toMatch(/private|secret|source-private/);
      expect(res.headers['cache-control']).toBe('no-store');
      if (status === 429 || status === 503) {
        expect(res.headers['retry-after']).toBe('60');
      }
    }
  });
  it('reports a missing MoonBoard key as unavailable without detail', async () => {
    service.link.mockRejectedValueOnce(new MoonBoardCredentialKeyUnavailable());
    const res = await run('account', 'POST', '{"username":"name","password":"secret"}');
    expect(res.statusCode).toBe(503);
    expect(res.body).not.toMatch(/secret|MOONBOARD_CREDENTIALS_SECRET|AURORA/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['retry-after']).toBe('60');
  });
  it('preflights stay unauthenticated and no-store', async () => {
    const res = await run('account', 'OPTIONS', '', false);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(validate).not.toHaveBeenCalled();
  });
});
