import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { generateKeyPairSync, sign } from 'node:crypto';
import { artifactName, deploymentRequest, main, validateReceipt, waitForReceipt } from './ota-server-deploy.mjs';
import { HOMELAB_APPLY_PATHS, otaDeployment, parseOtaHosting } from './lib/ota-hosting.mjs';
import { expectsOtaDeployment } from './mobile-ota-server-ready.mjs';

const release = {
  version: '3.2.6',
  repository: 'ghcr.io/mercuretechnologies/expo-open-ota',
  digest: `sha256:${'a'.repeat(64)}`,
};
// One-time test identity. No job token, published artifact or production check.
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const env = {
  GITHUB_REF: 'refs/heads/main',
  GITHUB_REPOSITORY: 'boardsesh/boardsesh',
  GITHUB_SHA: 'b'.repeat(40),
  GITHUB_RUN_ID: '1234',
  GITHUB_RUN_ATTEMPT: '2',
  HOMELAB_DEPLOY_ENABLED: 'true',
  OTA_RECEIPT_PUBLIC_KEY: publicKey.export({ type: 'spki', format: 'pem' }),
  OTA_RELAY_APP_ID: '71',
};
const request = deploymentRequest(release, env);
const issued = 1_900_000_000;
const receipt = {
  ...request,
  receiver_run_id: '42',
  protocol: 'ota-receipt-v1',
  status: 'verified',
  issued_at: issued,
};

function signed(value = receipt, key = privateKey) {
  const payload = JSON.stringify(value, Object.keys(value).sort());
  return JSON.stringify({ payload, signature: sign(null, Buffer.from(payload), key).toString('base64') });
}

const check = {
  id: 456,
  name: 'OTA receipt 1234-2',
  app: { id: 71 },
  external_id: '1234-2',
  head_sha: env.GITHUB_SHA,
  status: 'completed',
  conclusion: 'success',
  output: { summary: signed() },
};
const waiting = { ...check, status: 'in_progress', conclusion: null, output: null };

function simulate(at, lag = 0) {
  let elapsed = 0;
  return waitForReceipt(request, env, {
    now: () => issued * 1000 + elapsed,
    pause: async (ms) => {
      elapsed += ms;
    },
    poll: async () => {
      elapsed += lag;
      const checks = at(elapsed);
      return { check_runs: checks, total_count: checks.length };
    },
  });
}

await test('Railway preflight works without the old receiver or a private repository token', async () => {
  // No GITHUB_OUTPUT path exists, so an attempted publication fails this test.
  await main('prepare', env);
  await main('wait', env);
  await main('prepare', { ...env, HOMELAB_DEPLOY_ENABLED: 'false', OTA_RECEIPT_PUBLIC_KEY: '' });
  await assert.rejects(main('prepare', { ...env, OTA_RECEIPT_PUBLIC_KEY: '' }));
  await assert.rejects(main('prepare', { ...env, GITHUB_REF: 'refs/heads/other' }));
});

await test('marker commits to the exact main release and sender attempt', () => {
  assert.equal(request.request_id, '1234-2');
  assert.equal(request.source_run_url, 'https://github.com/boardsesh/boardsesh/actions/runs/1234');
  assert.equal(
    artifactName(request),
    'ota-request-1234-2-1b9543b0c3fa1d8cf6d36c6042539fa0a0b9a32a1851c6b4f766e013bcae2743',
  );
  for (const field of Object.keys(request)) {
    assert.notEqual(artifactName({ ...request, [field]: 'other' }), artifactName(request));
  }
});
await test('disabled deployment, missing credential, foreign repo and non-main refs fail closed', () => {
  for (const patch of [
    { HOMELAB_DEPLOY_ENABLED: 'false' },
    { OTA_RECEIPT_PUBLIC_KEY: '' },
    { OTA_RELAY_APP_ID: '' },
    { GITHUB_REF: 'refs/heads/feature' },
    { GITHUB_REPOSITORY: 'fork/boardsesh' },
    { GITHUB_SHA: 'short' },
    { GITHUB_RUN_ATTEMPT: '0' },
  ]) {
    assert.throws(() => deploymentRequest(release, { ...env, ...patch }));
  }
  assert.throws(() => deploymentRequest({ ...release, digest: 'latest' }, env));
});

await test('forged, stale, future and mismatched receipts block publication', () => {
  const validate = (text) => validateReceipt(text, request, publicKey, issued * 1000);
  assert.deepEqual(validate(signed()), receipt);
  assert.throws(() => validate(undefined));
  assert.throws(() => validate(signed(receipt, generateKeyPairSync('ed25519').privateKey)));
  assert.throws(() => validate(signed().replace('verified', 'rejected')));
  for (const field of Object.keys(receipt)) {
    assert.throws(() => validate(signed({ ...receipt, [field]: 'other' })));
  }
  for (const patch of [
    { issued_at: issued - 301 },
    { issued_at: issued + 31 },
    { receiver_run_id: '0' },
    { extra: 1 },
  ]) {
    assert.throws(() => validate(signed({ ...receipt, ...patch })));
  }
});

await test('missing, duplicate, failed, foreign and replaced GitHub checks block publication', async () => {
  await assert.rejects(
    simulate(() => [check, check]),
    /Ambiguous/,
  );
  await assert.rejects(
    simulate((ms) => (ms ? [] : [waiting])),
    /did not appear/,
  );
  await assert.rejects(
    simulate((ms) => (ms ? [{ ...check, id: 888 }] : [waiting])),
    /identity/,
  );
  for (const patch of [
    { id: 0 },
    { name: 'other' },
    { app: { id: 72 } },
    { external_id: '1234-1' },
    { head_sha: 'c'.repeat(40) },
    { status: 'queued' },
    { output: null },
    { output: { summary: signed({ ...receipt, request_id: '1234-1' }) } },
  ]) {
    await assert.rejects(simulate(() => [{ ...check, ...patch }]));
  }
  for (const conclusion of ['failure', 'cancelled', 'timed_out', 'skipped', null]) {
    await assert.rejects(
      simulate(() => [{ ...check, conclusion }]),
      /verification failed/,
    );
  }
});

await test('queue delay must fit both the ten-minute appearance and 95-minute absolute budgets', async () => {
  const minute = 60_000;
  await assert.rejects(
    simulate(() => []),
    /timed out/,
  );
  await assert.rejects(
    simulate(() => [waiting]),
    /timed out/,
  );
  await assert.rejects(
    simulate(() => [check], 10 * minute),
    /timed out/,
  );
  const late = (ms) => {
    if (ms < 9 * minute) {
      return [];
    }
    if (ms < 94 * minute) {
      return [waiting];
    }
    return [{ ...check, output: { summary: signed({ ...receipt, issued_at: issued + ms / 1000 }) } }];
  };
  assert.equal((await simulate(late)).receiver_run_id, '42');
});

await test('a temporary Checks outage can recover within budget, repeated failures cannot', async (t) => {
  let attempts = 0;
  const options = { now: () => issued * 1000, pause: async () => {} };
  const token = { ...env, GITHUB_TOKEN: 'test-only' };
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    attempts++;
    if (attempts === 1) {
      throw new Error('network');
    }
    if (attempts < 4) {
      return new Response(null, { status: 503 });
    }
    return Response.json({ check_runs: [check], total_count: 1 });
  });
  assert.deepEqual(await waitForReceipt(request, token, options), receipt);
  assert.equal(attempts, 4);
  fetch.mock.mockImplementation(async () => new Response(null, { status: 502 }));
  await assert.rejects(waitForReceipt(request, token, options), /Retryable/);
  assert.equal(fetch.mock.callCount(), 9);
  fetch.mock.mockImplementation(async () => new Response(null, { status: 403 }));
  await assert.rejects(waitForReceipt(request, token, options), /403/);
  assert.equal(fetch.mock.callCount(), 10);
});

await test('hosting selects the exact deployment gate and unknown providers are rejected', () => {
  assert.equal(otaDeployment('railway').workflow, 'railway-drift.yml');
  assert.equal(otaDeployment('homelab').workflow, 'ota-server-deploy.yml');
  assert.throws(() => parseOtaHosting({ provider: 'unknown' }));
  assert.equal(
    expectsOtaDeployment({ provider: 'homelab', ref: 'refs/heads/main', changedFiles: ['infra/ota/server.json'] }),
    true,
  );
  assert.equal(
    expectsOtaDeployment({ provider: 'homelab', ref: 'refs/heads/feature', changedFiles: ['infra/ota/server.json'] }),
    false,
  );
  assert.equal(
    expectsOtaDeployment({ provider: 'homelab', ref: 'refs/heads/main', changedFiles: ['infra/railway/config.ts'] }),
    false,
  );
});

await test('sender push triggers exactly match the publishing gate paths', () => {
  const workflow = readFileSync(new URL('../.github/workflows/ota-server-deploy.yml', import.meta.url), 'utf8');
  const paths = [
    ...workflow
      .slice(workflow.indexOf('    paths:'), workflow.indexOf('  workflow_dispatch:'))
      .matchAll(/- '([^']+)'/g),
  ].map((match) => match[1]);
  assert.deepEqual(paths, HOMELAB_APPLY_PATHS);
  assert.match(workflow, /runs-on: ubuntu-latest/);
  assert.match(workflow, /environment: Homelab/);
  assert.doesNotMatch(workflow, /pull_request:|cancel-in-progress: true|HOMELAB_DISPATCH_TOKEN|repository_dispatch/);
});
