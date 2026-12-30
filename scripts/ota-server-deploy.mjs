// The public workflow has no deployment credentials. Its artifact name commits
// to the exact request. The verifier reconstructs it using GitHub's read API.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { readOtaHosting } from './lib/ota-hosting.mjs';

const REPO = 'boardsesh/boardsesh';
const APPEAR_MS = 10 * 60_000;
const WAIT_MS = 95 * 60_000;
const ID = /^[1-9]\d*$/;

function requireMain(env) {
  if (env.GITHUB_REF !== 'refs/heads/main' || env.GITHUB_REPOSITORY !== REPO) {
    throw new Error('Expected the Boardsesh main branch');
  }
}

function verificationKey(env) {
  if (!ID.test(env.OTA_RELAY_APP_ID ?? '')) {
    throw new Error('Missing relay App ID');
  }
  const key = createPublicKey(env.OTA_RECEIPT_PUBLIC_KEY ?? '');
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new Error('Expected an Ed25519 receipt verification key');
  }
  return key;
}

export function deploymentRequest(release, env) {
  requireMain(env);
  if (env.HOMELAB_DEPLOY_ENABLED !== 'true') {
    throw new Error('Homelab deployment is disabled');
  }
  verificationKey(env);
  if (
    !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA ?? '') ||
    !ID.test(env.GITHUB_RUN_ID ?? '') ||
    !ID.test(env.GITHUB_RUN_ATTEMPT ?? '') ||
    release.repository !== 'ghcr.io/mercuretechnologies/expo-open-ota' ||
    !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(release.version) ||
    release.version.length > 80 ||
    !/^sha256:[a-f0-9]{64}$/.test(release.digest)
  ) {
    throw new Error('Invalid OTA source run or server declaration');
  }
  return {
    digest: release.digest,
    request_id: `${env.GITHUB_RUN_ID}-${env.GITHUB_RUN_ATTEMPT}`,
    source_run_url: `https://github.com/${REPO}/actions/runs/${env.GITHUB_RUN_ID}`,
    source_sha: env.GITHUB_SHA,
    version: release.version,
  };
}

export function artifactName(request) {
  const hash = createHash('sha256')
    .update(JSON.stringify(request, Object.keys(request).sort()))
    .digest('hex');
  return `ota-request-${request.request_id}-${hash}`;
}

export function validateReceipt(text, request, key, now = Date.now()) {
  if (typeof text !== 'string' || text.length > 4096) {
    throw new Error('Missing or oversized receipt');
  }
  const { payload, signature } = JSON.parse(text);
  if (typeof payload !== 'string' || !verify(null, Buffer.from(payload), key, Buffer.from(signature, 'base64'))) {
    throw new Error('Untrusted OTA receipt');
  }
  const result = JSON.parse(payload);
  const expected = { ...request, status: 'verified', protocol: 'ota-receipt-v1' };
  for (const [field, value] of Object.entries(expected)) {
    if (result[field] !== value) {
      throw new Error(`Receipt mismatch for ${field}`);
    }
  }
  if (
    Object.keys(result).length !== Object.keys(expected).length + 2 ||
    typeof result.receiver_run_id !== 'string' ||
    !ID.test(result.receiver_run_id) ||
    !Number.isSafeInteger(result.issued_at) ||
    result.issued_at > now / 1000 + 30 ||
    now / 1000 - result.issued_at > 300
  ) {
    throw new Error('Invalid or stale OTA receipt');
  }
  return result;
}

class TemporaryReadError extends Error {}

async function readChecks(request, env) {
  if (!env.GITHUB_TOKEN) {
    throw new Error('Missing checks read permission');
  }
  const url = new URL(`https://api.github.com/repos/${REPO}/commits/${request.source_sha}/check-runs`);
  url.searchParams.set('check_name', `OTA receipt ${request.request_id}`);
  url.searchParams.set('filter', 'all');
  let response;
  try {
    response = await fetch(url, {
      headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json' },
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new TemporaryReadError('Cannot reach the checks API');
  }
  if (response.status === 429 || response.status >= 500) {
    throw new TemporaryReadError('Retryable checks API failure');
  }
  if (!response.ok) {
    throw new Error(`Cannot read OTA receipt checks (HTTP ${response.status})`);
  }
  return response.json();
}

export async function waitForReceipt(request, env, { now = Date.now, pause = sleep, poll = readChecks } = {}) {
  const key = verificationKey(env);
  const started = now();
  let id;
  let failures = 0;
  while (now() - started < (id ? WAIT_MS : APPEAR_MS)) {
    let response;
    try {
      response = await poll(request, env);
      failures = 0;
    } catch (error) {
      if (!(error instanceof TemporaryReadError) || ++failures >= 5) {
        throw error;
      }
      await pause(20_000);
      continue;
    }
    const { check_runs: checks, total_count: count } = response;
    if (!Array.isArray(checks) || checks.length !== count || count > 1) {
      throw new Error('Ambiguous check runs');
    }
    const elapsed = now() - started;
    if (elapsed >= WAIT_MS || (!id && elapsed >= APPEAR_MS)) {
      throw new Error('OTA deployment timed out');
    }
    const check = checks[0];
    if (!check) {
      if (id) {
        throw new Error('Matching receipt check did not appear');
      }
    } else {
      if (
        check.name !== `OTA receipt ${request.request_id}` ||
        check.head_sha !== request.source_sha ||
        check.external_id !== request.request_id ||
        String(check.app?.id) !== env.OTA_RELAY_APP_ID ||
        !Number.isSafeInteger(check.id) ||
        check.id < 1 ||
        (id && id !== check.id)
      ) {
        throw new Error('Unexpected OTA check identity');
      }
      id = check.id;
      if (check.status === 'completed') {
        if (check.conclusion !== 'success') {
          throw new Error('OTA verification failed');
        }
        return validateReceipt(check.output?.summary, request, key, now());
      }
      if (check.status !== 'in_progress') {
        throw new Error('Unexpected OTA check state');
      }
    }
    await pause(20_000);
  }
  throw new Error('OTA deployment timed out');
}

export async function main(mode, env = process.env) {
  requireMain(env);
  if (readOtaHosting() === 'railway') {
    if (mode === 'wait') {
      return;
    }
    if (mode !== 'prepare') {
      throw new Error('Railway owns OTA hosting');
    }
    if (env.HOMELAB_DEPLOY_ENABLED === 'true') {
      verificationKey(env);
    }
    console.log('Railway owns OTA. No homelab request issued.');
    return;
  }
  const release = JSON.parse(readFileSync(new URL('../infra/ota/server.json', import.meta.url), 'utf8'));
  const request = deploymentRequest(release, env);
  if (mode === 'prepare') {
    writeFileSync('ota-request.json', JSON.stringify(request), { flag: 'wx' });
    appendFileSync(env.GITHUB_OUTPUT, `name=${artifactName(request)}\n`);
  } else if (mode === 'wait') {
    const result = await waitForReceipt(request, env);
    console.log(`Verified OTA request ${result.request_id}, receiver ${result.receiver_run_id}.`);
  } else {
    throw new Error('Expected prepare or wait');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv[2]).catch(() => {
    console.error('OTA deployment check failed. Review the approved source, relay and receipt.');
    process.exitCode = 1;
  });
}
