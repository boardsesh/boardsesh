import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const DOCS_PROJECT = 'boardsesh-docs';
export const DOCS_DOMAIN = 'docs.boardsesh.com';
export const DOCS_SUBDOMAIN = 'boardsesh-docs.pages.dev';
const API_ORIGIN = 'https://api.cloudflare.com/client/v4';

/** @typedef {(input: string, init?: RequestInit) => Promise<Response>} DocsPagesFetch */
/** @typedef {Record<string, string | undefined>} DocsPagesEnvironment */

/**
 * @param {unknown} contents
 * @returns {contents is Record<string, unknown>}
 */
function isRecord(contents) {
  return typeof contents === 'object' && contents !== null && !Array.isArray(contents);
}

/** @typedef {{code: number, message: string}} CloudflareError */
/** @typedef {{success: boolean, errors: CloudflareError[], result?: unknown}} CloudflareEnvelope */

/**
 * @param {unknown} contents
 * @returns {contents is CloudflareEnvelope}
 */
function isEnvelope(contents) {
  return (
    isRecord(contents) &&
    typeof contents.success === 'boolean' &&
    Array.isArray(contents.errors) &&
    contents.errors.every(
      (error) =>
        isRecord(error) &&
        typeof error.code === 'number' &&
        Number.isInteger(error.code) &&
        typeof error.message === 'string',
    )
  );
}

export class CloudflareApiError extends Error {
  /**
   * @param {number} status
   * @param {string} message
   */
  constructor(status, message) {
    super(message);
    this.name = 'CloudflareApiError';
    this.status = status;
  }
}

/**
 * Provision only the dedicated direct-upload docs project and its exact domain.
 * Existing Git-backed projects, other branches and other subdomains are refused.
 * DNS, deployments and existing project/domain settings are never modified.
 * @param {{accountId: string, apiToken: string, fetchImpl?: DocsPagesFetch, timeoutMs?: number}} options
 */
export async function ensureDocsPages({ accountId, apiToken, fetchImpl = globalThis.fetch, timeoutMs = 15_000 }) {
  if (!/^[a-f0-9]{32}$/i.test(accountId ?? ''))
    throw new Error('CLOUDFLARE_ACCOUNT_ID must be a 32-character account ID.');
  if (typeof apiToken !== 'string' || !apiToken.trim() || apiToken !== apiToken.trim())
    throw new Error('CLOUDFLARE_API_TOKEN must be set without surrounding whitespace.');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000)
    throw new Error('Cloudflare request timeout must be between 1 and 30000 milliseconds.');

  /** @param {string} message */
  const safeMessage = (message) => message.split(apiToken).join('[REDACTED]').slice(0, 600);
  const projectPath = `/accounts/${accountId}/pages/projects/${DOCS_PROJECT}`;
  const domainPath = `${projectPath}/domains/${DOCS_DOMAIN}`;

  /**
   * @param {'GET' | 'POST'} method
   * @param {string} path
   * @param {Record<string, string>} [body]
   * @returns {Promise<Record<string, unknown>>}
   */
  async function request(method, path, body) {
    const controller = new AbortController();
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    try {
      /** @type {Promise<never>} */
      const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error(`Cloudflare ${method} timed out after ${timeoutMs} milliseconds.`));
        }, timeoutMs);
      });
      return await Promise.race([
        (async () => {
          const response = await fetchImpl(`${API_ORIGIN}${path}`, {
            method,
            headers: { Authorization: `Bearer ${apiToken}`, 'Content-Type': 'application/json' },
            ...(body ? { body: JSON.stringify(body) } : {}),
            redirect: 'error',
            cache: 'no-store',
            signal: controller.signal,
          });
          /** @type {unknown} */
          let envelope;
          try {
            envelope = await response.json();
          } catch {
            throw new Error(`Cloudflare ${method} returned non-JSON data (HTTP ${response.status}).`);
          }
          if (!isEnvelope(envelope))
            throw new Error(`Cloudflare ${method} returned an invalid API envelope (HTTP ${response.status}).`);
          if (!response.ok || !envelope.success || envelope.errors.length) {
            const details = envelope.errors.map((error) => `${error.code}: ${error.message}`).join('; ');
            // A malformed or contradictory 404 is never authority to create.
            if (response.status === 404 && (envelope.success || !envelope.errors.length))
              throw new Error('Cloudflare returned an inconsistent not-found envelope.');
            throw new CloudflareApiError(
              response.status,
              safeMessage(`Cloudflare ${method} failed (HTTP ${response.status})${details ? `: ${details}` : '.'}`),
            );
          }
          if (!isRecord(envelope.result)) throw new Error(`Cloudflare ${method} returned an invalid result.`);
          return envelope.result;
        })(),
        deadline,
      ]);
    } catch (error) {
      if (error instanceof CloudflareApiError) throw error;
      throw new Error(safeMessage(error instanceof Error ? error.message : `Cloudflare ${method} request failed.`));
    } finally {
      clearTimeout(timer);
    }
  }

  /** @param {string} path */
  async function getOrMissing(path) {
    try {
      return await request('GET', path);
    } catch (error) {
      if (error instanceof CloudflareApiError && error.status === 404) return null;
      throw error;
    }
  }

  /** @param {Record<string, unknown>} project */
  function validateProject(project) {
    if (
      project.name !== DOCS_PROJECT ||
      project.production_branch !== 'main' ||
      project.subdomain !== DOCS_SUBDOMAIN ||
      typeof project.id !== 'string' ||
      !project.id ||
      (project.source !== undefined && project.source !== null)
    )
      throw new Error(
        'Refusing incompatible docs Pages project: expected boardsesh-docs, main, boardsesh-docs.pages.dev and Direct Upload.',
      );
  }

  /** @param {Record<string, unknown>} domain */
  function validateDomain(domain) {
    if (domain.name !== DOCS_DOMAIN || typeof domain.id !== 'string' || !domain.id)
      throw new Error('Refusing an incompatible docs Pages custom domain.');
    if (
      typeof domain.status !== 'string' ||
      !['initializing', 'pending', 'active', 'deactivated', 'blocked', 'error'].includes(domain.status)
    )
      throw new Error('Docs Pages custom domain returned an invalid status.');
    if (!['initializing', 'pending', 'active'].includes(domain.status))
      throw new Error(`Docs Pages custom domain is not usable: ${domain.status}.`);
  }

  /**
   * A concurrent creator may win after the not-found GET. Only a conflict is
   * recoverable, and only if a fresh exact-resource GET validates ownership.
   * Authorization, network and validation errors are never hidden by a re-GET.
   * @param {string} getPath
   * @param {string} createPath
   * @param {Record<string, string>} body
   * @param {(result: Record<string, unknown>) => void} validate
   */
  async function ensure(getPath, createPath, body, validate) {
    const existing = await getOrMissing(getPath);
    if (existing) {
      validate(existing);
      return { resource: existing, created: false };
    }
    try {
      const created = await request('POST', createPath, body);
      validate(created);
      return { resource: created, created: true };
    } catch (error) {
      if (!(error instanceof CloudflareApiError) || error.status !== 409) throw error;
      const concurrent = await getOrMissing(getPath);
      if (!concurrent) throw error;
      validate(concurrent);
      return { resource: concurrent, created: false };
    }
  }

  const project = await ensure(
    projectPath,
    `/accounts/${accountId}/pages/projects`,
    { name: DOCS_PROJECT, production_branch: 'main' },
    validateProject,
  );
  const domain = await ensure(domainPath, `${projectPath}/domains`, { name: DOCS_DOMAIN }, validateDomain);
  return {
    project: DOCS_PROJECT,
    subdomain: DOCS_SUBDOMAIN,
    domain: DOCS_DOMAIN,
    projectCreated: project.created,
    domainAttached: domain.created,
    // validateDomain has already checked this result before ensure returns it.
    domainStatus: /** @type {'initializing' | 'pending' | 'active'} */ (domain.resource.status),
  };
}

/**
 * @param {{env?: DocsPagesEnvironment, args?: string[], fetchImpl?: DocsPagesFetch, stdout?: (message: string) => void, stderr?: (message: string) => void}} [options]
 */
export async function runCli({
  env = process.env,
  args = process.argv.slice(2),
  fetchImpl = globalThis.fetch,
  stdout = console.log,
  stderr = console.error,
} = {}) {
  try {
    if (args.length) throw new Error('This command accepts no arguments; its docs project and domain are fixed.');
    const result = await ensureDocsPages({
      accountId: env.CLOUDFLARE_ACCOUNT_ID ?? '',
      apiToken: env.CLOUDFLARE_API_TOKEN ?? '',
      fetchImpl,
    });
    stdout(JSON.stringify(result));
    return 0;
  } catch (error) {
    stderr(error instanceof Error ? error.message : 'Docs Pages provisioning failed.');
    return 1;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)
  process.exitCode = await runCli();
