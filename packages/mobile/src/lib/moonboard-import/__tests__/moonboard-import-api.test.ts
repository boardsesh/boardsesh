import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';

const authenticatedFetchMock = vi.fn();

vi.mock('../../auth-interceptor', () => ({ authenticatedFetch: authenticatedFetchMock }));
vi.mock('../../env', () => ({ BACKEND_URL: 'https://api.example.test/' }));

const {
  failureForResponse,
  fetchMoonBoardImportStatus,
  linkMoonBoardAccount,
  moonBoardImportFailureOf,
  MoonBoardImportError,
  parseMoonBoardImportStatus,
  parseRetryAfterSeconds,
  requestMoonBoardImport,
  unlinkMoonBoardAccount,
} = await import('../moonboard-import-api');

const FAKE_PASSWORD = 'fake-password-for-tests';

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

const unlinked = { linked: false, importOpen: true, import: null };
const queued = {
  linked: true,
  importOpen: true,
  import: {
    requestId: 'request-1',
    status: 'pending',
    requestedAt: '2026-12-01T10:00:00.000Z',
    completedAt: null,
    reason: null,
  },
};

beforeEach(() => {
  authenticatedFetchMock.mockReset();
});

describe('failureForResponse', () => {
  it('maps each documented answer to what the screen explains', () => {
    expect(failureForResponse(422, {}, null)).toEqual({ kind: 'wrong-login' });
    expect(failureForResponse(429, {}, '120')).toEqual({ kind: 'rate-limited', retryAfterSeconds: 120 });
    expect(failureForResponse(429, {}, null)).toEqual({ kind: 'rate-limited', retryAfterSeconds: 60 });
    expect(
      failureForResponse(503, { error: 'MoonBoard account verification is temporarily unavailable' }, '60'),
    ).toEqual({ kind: 'moonboard-unavailable', retryAfterSeconds: 60 });
    expect(failureForResponse(503, { code: 'moonboard_import_closed' }, null)).toEqual({ kind: 'not-open' });
    // No credential key on the server: nothing to link with, so closed.
    expect(failureForResponse(503, { error: 'MoonBoard account linking is not available yet' }, '60')).toEqual({
      kind: 'not-open',
    });
    expect(failureForResponse(404, {}, null)).toEqual({ kind: 'not-open' });
    expect(failureForResponse(409, {}, null)).toEqual({ kind: 'not-linked' });
    expect(failureForResponse(401, {}, null)).toEqual({ kind: 'signed-out' });
  });

  it('reads an unrelated 503 (auth admission, a busy server) and anything else as a plain failure', () => {
    expect(failureForResponse(503, { error: 'Authentication is temporarily unavailable' }, '1')).toEqual({
      kind: 'failed',
    });
    expect(failureForResponse(500, { error: 'Internal server error' }, null)).toEqual({ kind: 'failed' });
    expect(failureForResponse(400, {}, null)).toEqual({ kind: 'failed' });
  });
});

describe('parseRetryAfterSeconds', () => {
  it('reads whole seconds, clamps them, and falls back to a minute', () => {
    expect(parseRetryAfterSeconds('30')).toBe(30);
    expect(parseRetryAfterSeconds(' 90 ')).toBe(90);
    expect(parseRetryAfterSeconds('0')).toBe(1);
    expect(parseRetryAfterSeconds('9999999')).toBe(86_400);
    expect(parseRetryAfterSeconds('Wed, 21 Oct 2026 07:28:00 GMT')).toBe(60);
    expect(parseRetryAfterSeconds('-5')).toBe(60);
    expect(parseRetryAfterSeconds(null)).toBe(60);
  });
});

describe('parseMoonBoardImportStatus', () => {
  it('accepts the documented shapes', () => {
    expect(parseMoonBoardImportStatus(unlinked)).toEqual(unlinked);
    expect(parseMoonBoardImportStatus(queued)).toEqual(queued);
    expect(parseMoonBoardImportStatus({ linked: true })).toEqual({ linked: true, importOpen: false, import: null });
  });

  it('reads a missing or non-boolean importOpen as closed', () => {
    expect(parseMoonBoardImportStatus({ linked: false, import: null }).importOpen).toBe(false);
    expect(parseMoonBoardImportStatus({ linked: false, importOpen: 'true', import: null }).importOpen).toBe(false);
    expect(parseMoonBoardImportStatus({ linked: false, importOpen: false, import: null }).importOpen).toBe(false);
  });

  it('reads the stop reason, and anything unknown or missing as none', () => {
    const stopped = (reason: unknown) =>
      parseMoonBoardImportStatus({ ...queued, import: { ...queued.import, status: 'needs-attention', reason } }).import
        ?.reason;
    expect(stopped('credentials_rejected')).toBe('credentials_rejected');
    expect(stopped('credential_unreadable')).toBe('credential_unreadable');
    expect(stopped('something_new')).toBeNull();
    expect(stopped(undefined)).toBeNull();
  });

  it.each([
    ['not an object', 'nope'],
    ['no linked flag', { import: null }],
    ['an unknown state', { linked: true, import: { ...queued.import, status: 'exploded' } }],
    ['no request id', { linked: true, import: { ...queued.import, requestId: 4 } }],
    ['a numeric completion time', { linked: true, import: { ...queued.import, completedAt: 5 } }],
  ])('rejects %s', (_label, value) => {
    expect(() => parseMoonBoardImportStatus(value)).toThrow(MoonBoardImportError);
  });
});

describe('calls', () => {
  it('reads the status from the migration route with the session', async () => {
    authenticatedFetchMock.mockResolvedValueOnce(json(200, queued));
    await expect(fetchMoonBoardImportStatus()).resolves.toEqual(queued);
    const [url, init] = authenticatedFetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.example.test/api/moonboard-migration/status');
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
  });

  it('links with a trimmed login and does not ask for an import', async () => {
    authenticatedFetchMock.mockResolvedValueOnce(json(200, { linked: true, importOpen: true, import: null }));
    await expect(linkMoonBoardAccount('  climber@example.test ', FAKE_PASSWORD)).resolves.toEqual({
      linked: true,
      importOpen: true,
      import: null,
    });
    expect(authenticatedFetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = authenticatedFetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.example.test/api/moonboard-migration/account');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ username: 'climber@example.test', password: FAKE_PASSWORD });
  });

  it('asks for the import, and unlinks, on their own routes', async () => {
    authenticatedFetchMock.mockResolvedValueOnce(json(200, queued));
    await requestMoonBoardImport();
    authenticatedFetchMock.mockResolvedValueOnce(json(200, unlinked));
    await unlinkMoonBoardAccount();
    expect(authenticatedFetchMock.mock.calls.map(([url, init]) => [url, (init as RequestInit).method])).toEqual([
      ['https://api.example.test/api/moonboard-migration/request', 'POST'],
      ['https://api.example.test/api/moonboard-migration/account', 'DELETE'],
    ]);
  });

  it('turns a refused login into wrong-login without quoting the login or the password', async () => {
    authenticatedFetchMock.mockResolvedValueOnce(json(422, { error: 'MoonBoard rejected these credentials' }));
    const error = await linkMoonBoardAccount('climber', FAKE_PASSWORD).catch((caught: unknown) => caught);
    expect(moonBoardImportFailureOf(error)).toEqual({ kind: 'wrong-login' });
    expect(String((error as Error).message)).not.toContain(FAKE_PASSWORD);
    expect(String((error as Error).message)).not.toContain('climber');
  });

  it('reads the wait from Retry-After on a rate limit', async () => {
    authenticatedFetchMock.mockResolvedValueOnce(json(429, { error: 'Too many requests' }, { 'Retry-After': '300' }));
    const error = await linkMoonBoardAccount('climber', FAKE_PASSWORD).catch((caught: unknown) => caught);
    expect(moonBoardImportFailureOf(error)).toEqual({ kind: 'rate-limited', retryAfterSeconds: 300 });
  });

  it('reads a closed import as not-open', async () => {
    authenticatedFetchMock.mockResolvedValueOnce(
      json(503, { error: 'MoonBoard logbook import is not open yet', code: 'moonboard_import_closed' }),
    );
    const error = await requestMoonBoardImport().catch((caught: unknown) => caught);
    expect(moonBoardImportFailureOf(error)).toEqual({ kind: 'not-open' });
  });

  it('turns a transport error into network, dropping its text', async () => {
    authenticatedFetchMock.mockRejectedValueOnce(new Error(`socket hang up ${FAKE_PASSWORD}`));
    const error = await linkMoonBoardAccount('climber', FAKE_PASSWORD).catch((caught: unknown) => caught);
    expect(moonBoardImportFailureOf(error)).toEqual({ kind: 'network' });
    expect(String((error as Error).message)).not.toContain(FAKE_PASSWORD);
  });

  it('reads a 200 that is not the status shape as a failure', async () => {
    authenticatedFetchMock.mockResolvedValueOnce(new Response('<html>', { status: 200 }));
    const error = await fetchMoonBoardImportStatus().catch((caught: unknown) => caught);
    expect(moonBoardImportFailureOf(error)).toEqual({ kind: 'failed' });
  });

  it('reads an unknown error as failed', () => {
    expect(moonBoardImportFailureOf(new Error('boom'))).toEqual({ kind: 'failed' });
  });
});
