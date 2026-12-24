import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CloudflareApiError,
  DOCS_DOMAIN,
  DOCS_PROJECT,
  DOCS_SUBDOMAIN,
  ensureDocsPages,
  runCli,
} from '../ensure-docs-pages.mjs';

type DocsPagesFetch = NonNullable<Parameters<typeof ensureDocsPages>[0]['fetchImpl']>;

const accountId = 'a'.repeat(32);
const apiToken = 'test-api-token-not-a-secret';
const projectUrl = `https://api.cloudflare.com/client/v4/accounts/${accountId}/pages/projects/${DOCS_PROJECT}`;
const domainUrl = `${projectUrl}/domains/${DOCS_DOMAIN}`;
const project = { id: 'project-id', name: DOCS_PROJECT, production_branch: 'main', subdomain: DOCS_SUBDOMAIN };
const domain = { id: 'domain-id', name: DOCS_DOMAIN, status: 'active' };

function success(result: unknown) {
  return Response.json({ success: true, errors: [], messages: [], result });
}

function failure(status: number, message = 'Cloudflare error') {
  return Response.json({ success: false, errors: [{ code: 1000, message }], result: null }, { status });
}

function responses(...queued: Response[]) {
  const fetchImpl = vi.fn<DocsPagesFetch>(async () => {
    const next = queued.shift();
    if (!next) throw new Error('Unexpected extra API request');
    return next;
  });
  return { fetchImpl, options: { accountId, apiToken, fetchImpl } };
}

afterEach(() => vi.useRealTimers());

describe('ensureDocsPages', () => {
  it('accepts the exact existing Direct Upload project/domain without mutation', async () => {
    const { options, fetchImpl } = responses(success({ ...project, source: null }), success(domain));
    await expect(ensureDocsPages(options)).resolves.toEqual({
      project: DOCS_PROJECT,
      subdomain: DOCS_SUBDOMAIN,
      domain: DOCS_DOMAIN,
      projectCreated: false,
      domainAttached: false,
      domainStatus: 'active',
    });
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([projectUrl, domainUrl]);
    for (const [, request] of fetchImpl.mock.calls) {
      expect(request).toMatchObject({ method: 'GET', redirect: 'error', cache: 'no-store' });
      expect(new Headers(request?.headers).get('authorization')).toBe(`Bearer ${apiToken}`);
      expect(request?.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it('creates only resources whose exact GET returned a valid 404', async () => {
    const { options, fetchImpl } = responses(
      failure(404),
      success(project),
      failure(404),
      success({ ...domain, status: 'pending' }),
    );
    await expect(ensureDocsPages(options)).resolves.toMatchObject({
      projectCreated: true,
      domainAttached: true,
      domainStatus: 'pending',
    });
    expect(fetchImpl.mock.calls.map(([url, request]) => [url, request?.method])).toEqual([
      [projectUrl, 'GET'],
      [projectUrl.replace(`/${DOCS_PROJECT}`, ''), 'POST'],
      [domainUrl, 'GET'],
      [`${projectUrl}/domains`, 'POST'],
    ]);
    const projectBody = fetchImpl.mock.calls[1][1]?.body;
    const domainBody = fetchImpl.mock.calls[3][1]?.body;
    if (typeof projectBody !== 'string' || typeof domainBody !== 'string')
      throw new Error('Expected JSON request bodies for project creation and domain attachment.');
    expect(JSON.parse(projectBody)).toEqual({
      name: DOCS_PROJECT,
      production_branch: 'main',
    });
    expect(JSON.parse(domainBody)).toEqual({ name: DOCS_DOMAIN });
  });

  it('attaches a missing domain without modifying an existing project', async () => {
    const { options, fetchImpl } = responses(
      success(project),
      failure(404),
      success({ ...domain, status: 'initializing' }),
    );
    await expect(ensureDocsPages(options)).resolves.toMatchObject({ projectCreated: false, domainAttached: true });
    expect(fetchImpl.mock.calls.filter(([, request]) => request?.method === 'POST').map(([url]) => url)).toEqual([
      `${projectUrl}/domains`,
    ]);
  });

  it.each([
    { name: 'unrelated-project' },
    { production_branch: 'preview' },
    { subdomain: 'somebody-else.pages.dev' },
    { source: { type: 'github', config: {} } },
    { source: {} },
    { id: '' },
  ])('refuses incompatible project ownership/configuration %j', async (override) => {
    const { options, fetchImpl } = responses(success({ ...project, ...override }));
    await expect(ensureDocsPages(options)).rejects.toThrow('Refusing incompatible docs Pages project');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it.each([
    { name: 'other.boardsesh.com' },
    { id: '' },
    { status: ['active'] },
    { status: 'deactivated' },
    { status: 'blocked' },
    { status: 'error' },
  ])('refuses incompatible or failed custom domains %j', async (override) => {
    const { options, fetchImpl } = responses(success(project), success({ ...domain, ...override }));
    await expect(ensureDocsPages(options)).rejects.toThrow(/domain/);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it.each([401, 403, 429, 500])('preserves GET HTTP %i without attempting creation', async (status) => {
    const { options, fetchImpl } = responses(failure(status, 'original API failure'));
    await expect(ensureDocsPages(options)).rejects.toMatchObject({
      name: 'CloudflareApiError',
      status,
      message: expect.stringContaining('original API failure'),
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it.each([400, 401, 403, 429, 500])('preserves POST HTTP %i instead of masking it with a race GET', async (status) => {
    const { options, fetchImpl } = responses(failure(404), failure(status, 'creation denied'));
    await expect(ensureDocsPages(options)).rejects.toMatchObject({
      status,
      message: expect.stringContaining('creation denied'),
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('recovers a concurrent project creator only after matching scoped ownership', async () => {
    const { options, fetchImpl } = responses(failure(404), failure(409), success(project), success(domain));
    await expect(ensureDocsPages(options)).resolves.toMatchObject({ projectCreated: false, domainAttached: false });
    expect(fetchImpl.mock.calls[2][0]).toBe(projectUrl);
  });

  it('recovers a concurrent domain attachment only after matching the exact scoped domain', async () => {
    const { options, fetchImpl } = responses(success(project), failure(404), failure(409), success(domain));
    await expect(ensureDocsPages(options)).resolves.toMatchObject({ domainAttached: false });
    expect(fetchImpl.mock.calls[3][0]).toBe(domainUrl);
  });

  it('rejects mismatching ownership after a creation conflict', async () => {
    const { options, fetchImpl } = responses(
      failure(404),
      failure(409),
      success({ ...project, source: { type: 'github' } }),
    );
    await expect(ensureDocsPages(options)).rejects.toThrow('Refusing incompatible');
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('preserves a conflict when the resource is still missing on the bounded re-GET', async () => {
    const { options, fetchImpl } = responses(failure(404), failure(409), failure(404));
    await expect(ensureDocsPages(options)).rejects.toMatchObject({ status: 409 });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('does not hide authorization failure during a conflict ownership check', async () => {
    const { options } = responses(failure(404), failure(409), failure(403, 'verification denied'));
    await expect(ensureDocsPages(options)).rejects.toMatchObject({
      status: 403,
      message: expect.stringContaining('verification denied'),
    });
  });

  it.each([
    new Response('<html>missing</html>', { status: 404 }),
    Response.json({ success: false, errors: [] }, { status: 404 }),
    Response.json({ success: true, errors: [], result: null }, { status: 404 }),
    Response.json({ errors: [{ code: 1000, message: 'missing' }] }, { status: 404 }),
    Response.json({ success: false, errors: [{ message: 'missing without code' }] }, { status: 404 }),
    success(null),
  ])('rejects malformed envelopes without mutating resources', async (response) => {
    const { options, fetchImpl } = responses(response);
    await expect(ensureDocsPages(options)).rejects.toThrow();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('rejects a 200 response whose success flag is false', async () => {
    const { options, fetchImpl } = responses(failure(200, 'API-level failure'));
    await expect(ensureDocsPages(options)).rejects.toBeInstanceOf(CloudflareApiError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('bounds stalled fetches and aborts the request without retrying', async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn<DocsPagesFetch>(() => new Promise<Response>(() => {}));
    const operation = ensureDocsPages({ accountId, apiToken, fetchImpl, timeoutMs: 25 });
    const rejection = expect(operation).rejects.toThrow('timed out after 25 milliseconds');
    await vi.advanceTimersByTimeAsync(25);
    await rejection;
    expect(fetchImpl.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('bounds a response body that never completes', async () => {
    vi.useFakeTimers();
    const stalledBody = new ReadableStream<Uint8Array>({ start() {} });
    const { options, fetchImpl } = responses(new Response(stalledBody));
    const operation = ensureDocsPages({ ...options, timeoutMs: 25 });
    const rejection = expect(operation).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(25);
    await rejection;
    expect(fetchImpl.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });

  it('validates credentials and bounds before sending any request', async () => {
    const { options, fetchImpl } = responses();
    await expect(ensureDocsPages({ ...options, accountId: '../other-account' })).rejects.toThrow('ACCOUNT_ID');
    await expect(ensureDocsPages({ ...options, apiToken: '' })).rejects.toThrow('API_TOKEN');
    await expect(ensureDocsPages({ ...options, timeoutMs: 0 })).rejects.toThrow('timeout');
    await expect(ensureDocsPages({ ...options, timeoutMs: 30_001 })).rejects.toThrow('timeout');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('safe provisioning CLI', () => {
  it('uses only CLOUDFLARE credentials and prints a credential-free result', async () => {
    const { fetchImpl } = responses(success(project), success(domain));
    const stdout = vi.fn();
    const stderr = vi.fn();
    await expect(
      runCli({
        env: { CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_API_TOKEN: apiToken },
        args: [],
        fetchImpl,
        stdout,
        stderr,
      }),
    ).resolves.toBe(0);
    expect(JSON.parse(stdout.mock.calls[0][0])).toMatchObject({ project: DOCS_PROJECT, domain: DOCS_DOMAIN });
    expect(stdout.mock.calls[0][0]).not.toContain(apiToken);
    expect(stderr).not.toHaveBeenCalled();
  });

  it('refuses alternate targets and missing credentials before any API call', async () => {
    const fetchImpl = vi.fn<DocsPagesFetch>();
    const stderr = vi.fn();
    await expect(runCli({ env: {}, args: [], fetchImpl, stderr })).resolves.toBe(1);
    await expect(runCli({ env: {}, args: ['other-project'], fetchImpl, stderr })).resolves.toBe(1);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('redacts the token even if an API error echoes it', async () => {
    const { fetchImpl } = responses(failure(403, `denied ${apiToken}`));
    const stderr = vi.fn();
    await expect(
      runCli({
        env: { CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_API_TOKEN: apiToken },
        args: [],
        fetchImpl,
        stderr,
      }),
    ).resolves.toBe(1);
    expect(stderr.mock.calls[0][0]).toContain('HTTP 403');
    expect(stderr.mock.calls[0][0]).toContain('[REDACTED]');
    expect(stderr.mock.calls[0][0]).not.toContain(apiToken);
  });
});
