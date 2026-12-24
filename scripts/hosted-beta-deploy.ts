import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { desiredR2Buckets, ZONE_NAME } from '../infra/cloudflare/config';
import { r2LifecycleRuleMatches } from '../infra/cloudflare/plan';
import manifest from '../infra/video/wrangler.json';
import {
  applyR2LifecycleRule,
  cfRequest,
  CloudflareApiRequestError,
  fetchR2LifecycleRules,
  resolveZoneId,
} from './cloudflare-apply';

const hostname = 'video.boardsesh.com';
const origin = `https://${hostname}`;
const sourceBucket = 'boardsesh-beta-sources';
const playbackBucket = 'boardsesh-beta-playback';

class DeploymentError extends Error {}

interface WorkerDomain {
  hostname: string;
  service: string;
  enabled?: boolean;
  environment?: string;
}

async function checkDomain(accountId: string, token: string, required: boolean) {
  const domains = await cfRequest<WorkerDomain[]>(
    token,
    'GET',
    `/accounts/${accountId}/workers/domains?hostname=${hostname}`,
  );
  if (!required && Array.isArray(domains) && domains.length === 0) {
    // Non-interactive Wrangler can replace DNS records when binding a new custom domain.
    const zone = await resolveZoneId(token, ZONE_NAME);
    const records = await cfRequest<unknown[]>(token, 'GET', `/zones/${zone}/dns_records?name=${hostname}`);
    if (!Array.isArray(records) || records.length > 0) {
      throw new DeploymentError('Cannot bind the video hostname until its existing DNS records are reviewed.');
    }
    return;
  }
  if (
    !Array.isArray(domains) ||
    domains.length !== 1 ||
    domains[0].hostname !== hostname ||
    domains[0].service !== manifest.name ||
    (domains[0].environment !== undefined && domains[0].environment !== 'production') ||
    domains[0].enabled === false
  ) {
    throw new DeploymentError('Unable to confirm the video hostname belongs to the video Worker.');
  }
}

async function checkBucket(accountId: string, token: string, bucket: string) {
  const path = `/accounts/${accountId}/r2/buckets/${bucket}/domains`;
  const custom = await cfRequest<{ domains: unknown[] }>(token, 'GET', `${path}/custom`);
  const managed = await cfRequest<{ enabled: boolean }>(token, 'GET', `${path}/managed`);
  if (!Array.isArray(custom.domains) || custom.domains.length !== 0 || managed.enabled !== false) {
    throw new DeploymentError(`Confirm that ${bucket} has no custom domain and r2.dev is off.`);
  }
}

async function ensureQueue(accountId: string, token: string, name: string) {
  const path = `/accounts/${accountId}/queues`;
  const queues = await cfRequest<{ queue_name: string; settings?: { delivery_paused?: boolean } }[]>(
    token,
    'GET',
    `${path}?name=${encodeURIComponent(name)}`,
  );
  if (!Array.isArray(queues) || queues.some((queue) => queue.queue_name !== name)) {
    throw new DeploymentError('Unexpected queue listing. Check the Cloudflare account.');
  }
  if (queues.some((queue) => queue.settings?.delivery_paused)) {
    throw new DeploymentError(`Delivery is paused for ${name}. Confirm the pause before deploying.`);
  }
  if (queues.length === 0) {
    await cfRequest(token, 'POST', path, { queue_name: name });
    console.log(`Created ${name}`);
  }
}

/** Only reconcile the two video queues and the managed upload expiration rule. */
export async function prepareVideoDeployment(accountId: string, token: string) {
  const expiry = desiredR2Buckets.find((bucket) => bucket.name === sourceBucket)?.lifecycleRule;
  const consumer = manifest.queues.consumers[0];
  if (
    !expiry ||
    manifest.name !== 'boardsesh-hosted-beta' ||
    manifest.vars.WORKER_ORIGIN !== origin ||
    manifest.routes.length !== 1 ||
    manifest.routes[0].pattern !== hostname ||
    !manifest.routes[0].custom_domain ||
    manifest.workers_dev ||
    manifest.preview_urls ||
    manifest.r2_buckets.length !== 2 ||
    manifest.r2_buckets.find(({ binding }) => binding === 'SOURCES')?.bucket_name !== sourceBucket ||
    manifest.r2_buckets.find(({ binding }) => binding === 'PLAYBACK')?.bucket_name !== playbackBucket ||
    manifest.queues.producers.length !== 1 ||
    manifest.queues.consumers.length !== 1 ||
    manifest.queues.producers[0].binding !== 'ENCODE' ||
    manifest.queues.producers[0].queue !== consumer.queue ||
    consumer.queue !== 'boardsesh-beta-encode' ||
    consumer.dead_letter_queue !== 'boardsesh-beta-failures'
  ) {
    throw new DeploymentError('Check the production video bindings and source retention policy.');
  }
  console.log('Checking private R2 storage');
  await checkBucket(accountId, token, sourceBucket);
  await checkBucket(accountId, token, playbackBucket);
  console.log('Checking Worker custom domain');
  await checkDomain(accountId, token, false);
  console.log('Checking upload expiry');
  await applyR2LifecycleRule(token, accountId, sourceBucket, expiry);
  const rules = await fetchR2LifecycleRules(token, accountId, sourceBucket);
  if (!rules || !r2LifecycleRuleMatches(rules, expiry)) {
    throw new DeploymentError('Could not verify the seven-day R2 upload expiry.');
  }
  console.log('Checking video queues');
  await ensureQueue(accountId, token, consumer.dead_letter_queue);
  await ensureQueue(accountId, token, consumer.queue);
}

function checkSecret(serviceToken: string | undefined): asserts serviceToken is string {
  if (!serviceToken || !/^[!-~]{32,}$/.test(serviceToken)) {
    throw new DeploymentError('Missing or invalid video service secret.');
  }
}

export async function verifyVideoDeployment(accountId: string, token: string, serviceToken: string) {
  checkSecret(serviceToken);
  await checkDomain(accountId, token, true);
  const url = `${origin}/internal/videos/${randomUUID()}/status`;
  const request = { method: 'POST', redirect: 'error' } as const;
  const unsigned = await fetch(url, { ...request, signal: AbortSignal.timeout(8000) });
  if (unsigned.status !== 404) {
    throw new DeploymentError(`Unexpected unsigned status (HTTP ${unsigned.status}).`);
  }
  const signed = await fetch(url, {
    ...request,
    headers: { Authorization: `Bearer ${serviceToken}` },
    signal: AbortSignal.timeout(8000),
  });
  if (signed.status !== 200 || (await signed.json())?.status !== 'missing') {
    throw new DeploymentError(`Unexpected authenticated status (HTTP ${signed.status}).`);
  }
}

async function run() {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!accountId || !/^[a-f0-9]{32}$/i.test(accountId) || !token) {
    throw new DeploymentError('Missing or invalid Cloudflare production settings.');
  }
  const serviceToken = process.env.HOSTED_BETA_SERVICE_TOKEN;
  checkSecret(serviceToken);
  if (process.argv[2] === 'prepare') {
    return prepareVideoDeployment(accountId, token);
  }
  if (process.argv[2] !== 'verify') {
    throw new DeploymentError('Expected prepare or verify with the production video secret.');
  }
  // Allow time for Cloudflare to provision the custom domain and TLS certificate.
  for (let attempt = 1; ; attempt++) {
    try {
      await verifyVideoDeployment(accountId, token, serviceToken);
      console.log('Verified public denial and authenticated Worker status.');
      return;
    } catch (error) {
      if (attempt >= 12 || error instanceof CloudflareApiRequestError) {
        throw error;
      }
      console.log('Waiting 10 seconds for the video domain and Worker.');
      await delay(10_000);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch((error: unknown) => {
    // API bodies and exception messages may contain private configuration.
    if (error instanceof CloudflareApiRequestError) {
      const codes = error.cfErrors.map(({ code }) => Number(code)).join(', ');
      console.error(
        `Cloudflare HTTP ${error.status} (codes ${codes || 'unavailable'}). Check Production token permissions.`,
      );
    } else {
      console.error(
        error instanceof DeploymentError
          ? error.message
          : 'Video deployment check failed. Check R2 policies and network connectivity.',
      );
    }
    process.exitCode = 1;
  });
}
