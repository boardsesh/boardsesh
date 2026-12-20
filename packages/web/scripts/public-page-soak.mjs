import { fork } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import {
  fetchClimb,
  isFlightRequest,
  isRenderedClimb,
  retentionBaselineDue,
  renderedRateFraction,
  withinRenderBudget,
} from './public-page-soak-traffic.mjs';

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : process.argv[index + 1];
}

const standalone = option('standalone-dir');
const pathsFile = option('paths-file');
if (!standalone || !pathsFile) {
  throw new Error(
    'Pass --standalone-dir <built standalone/packages/web> and --paths-file <JSON array of real climb paths>',
  );
}
const minutes = Number(option('minutes', '60'));
const requestsPerMinute = Number(option('requests-per-minute', '800'));
const maximumOutstanding = 64;
if (!Number.isFinite(minutes) || minutes < 1 || !Number.isFinite(requestsPerMinute) || requestsPerMinute < 1) {
  throw new Error('Soak duration and rate must be positive numbers');
}
const suppliedPaths = JSON.parse(await readFile(pathsFile, 'utf8'));
if (
  !Array.isArray(suppliedPaths) ||
  suppliedPaths.some((path) => typeof path !== 'string' || !/^\/[^/?#][^?#]*\/view\/[^/?#]+(?:\?_rsc=)?$/.test(path))
) {
  throw new Error('Supply canonical public climb paths with only the optional ?_rsc= suffix');
}
const paths = [...new Set(suppliedPaths.map((path) => path.split('?')[0]))];
if (paths.length < 10_000) {
  throw new Error('Supply at least 10,000 distinct real public climb paths');
}
const snapshotRoot = option('snapshot-dir');
if (process.argv.includes('--snapshot-dir') && (!snapshotRoot || minutes >= 60 || process.env.CI)) {
  throw new Error('Pass --snapshot-dir <private local folder> only for short diagnostic runs outside CI');
}

// Refuse production data even when the caller accidentally inherits a live shell.
const allowDockerHost = process.argv.includes('--allow-docker-host');
const localHosts = ['localhost', '127.0.0.1', '[::1]', ...(allowDockerHost ? ['host.docker.internal'] : [])];
for (const variable of [
  'DATABASE_URL',
  'READ_REPLICA_URL',
  'WEB_DATABASE_URL',
  'BACKEND_INTERNAL_URL',
  'NEXT_PUBLIC_WS_URL',
  'NEXT_PUBLIC_GRAPHQL_URL',
]) {
  const configured = process.env[variable];
  if (!configured) {
    continue;
  }
  const hostname = new URL(configured).hostname;
  if (!localHosts.includes(hostname)) {
    throw new Error(`${variable} must point at an isolated loopback fixture`);
  }
}
if (!process.env.DATABASE_URL) {
  throw new Error('Set DATABASE_URL to the isolated seeded development database');
}
if (!process.env.BACKEND_INTERNAL_URL) {
  throw new Error('Set BACKEND_INTERNAL_URL to the isolated development backend or a loopback fixture');
}
if (new URL(process.env.BACKEND_INTERNAL_URL).pathname !== '/graphql') {
  throw new Error('BACKEND_INTERNAL_URL must include the /graphql endpoint path');
}

// Heap snapshots contain process secrets. Never put them in a CI report or
// reuse another run's files. mkdtemp creates a new mode-0700 subdirectory.
const snapshotDirectory = snapshotRoot ? await mkdtemp(resolve(snapshotRoot, 'soak-')) : undefined;
const reservation = createServer();
await new Promise((resolveListen, reject) => {
  reservation.once('error', reject);
  reservation.listen(0, '127.0.0.1', resolveListen);
});
const address = reservation.address();
if (!address || typeof address === 'string') {
  throw new Error('Could not reserve the standalone port');
}
const port = address.port;
await new Promise((resolveClose) => reservation.close(resolveClose));
const origin = `http://127.0.0.1:${port}`;
const samples = [];
const output = resolve(option('output', 'public-page-soak.json'));
const guardPreload = resolve(
  option('guard-preload', fileURLToPath(new URL('./public-page-load-guard-preload.cjs', import.meta.url))),
);
const samplerPreload = fileURLToPath(new URL('./public-page-soak-sample.cjs', import.meta.url));
const cataloguePath = fileURLToPath(new URL('../../shared/i18n/locales/en-US/climbs.json', import.meta.url));
const catalogue = JSON.parse(await readFile(cataloguePath, 'utf8'));
const sourceFiles = {
  harness: fileURLToPath(import.meta.url),
  traffic: fileURLToPath(new URL('./public-page-soak-traffic.mjs', import.meta.url)),
  guardPreload,
  guard: resolve(guardPreload, '../public-page-load-guard.cjs'),
  samplerPreload,
  standaloneEntry: resolve(standalone, 'server.js'),
  catalogue: cataloguePath,
};
const sourceHashes = Object.fromEntries(
  await Promise.all(
    Object.entries(sourceFiles).map(async ([name, path]) => [
      name,
      createHash('sha256')
        .update(await readFile(path))
        .digest('hex'),
    ]),
  ),
);
const evidence = { revision: option('revision', null), sourceFiles, sourceHashes, startedAt: new Date().toISOString() };

function renderedText(body, text) {
  const escaped = text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll("'", '&#x27;');
  return (
    body.includes(`>${escaped}<`) ||
    body.includes(`"children":${JSON.stringify(text)}`) ||
    body.includes(`"pendingMessage":${JSON.stringify(text)}`)
  );
}
const server = fork(resolve(standalone, 'server.js'), [], {
  cwd: resolve(standalone),
  execArgv: [
    // Match the production process's roughly 1.95 GiB V8 heap on a large host.
    '--max-old-space-size=1900',
    '--expose-gc',
    '--require',
    guardPreload,
    '--require',
    samplerPreload,
  ],
  env: {
    ...process.env,
    NODE_OPTIONS: '',
    NODE_ENV: 'production',
    SENTRY_ENVIRONMENT: 'test',
    PUBLIC_PAGE_SOAK_ALLOW_DOCKER_HOST: allowDockerHost ? '1' : '',
    PORT: String(port),
    HOSTNAME: '127.0.0.1',
    NEXTAUTH_URL: 'https://soak.boardsesh.test',
    BASE_URL: 'https://soak.boardsesh.test',
  },
  stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
});
let fatal = null;
server.on('error', (error) => {
  fatal ??= error.message;
});
let logsTail = '';
for (const stream of [server.stdout, server.stderr]) {
  stream.on('data', (chunk) => {
    const text = chunk.toString();
    logsTail = (logsTail + text).slice(-8_192);
    if (/FATAL ERROR|heap out of memory/i.test(text)) {
      fatal = 'JavaScript heap exhausted';
    }
  });
}
server.on('message', (message) => {
  if (message?.type === 'public-page-soak-sample') {
    samples.push(message);
  }
});
let sampleSequence = 0;
function takeSample(forceGc) {
  return new Promise((resolveSample, reject) => {
    if (!server.connected) {
      reject(new Error('Standalone IPC channel closed'));
      return;
    }
    const requestId = ++sampleSequence;
    const snapshotPath =
      forceGc && snapshotDirectory ? resolve(snapshotDirectory, `sample-${requestId}.heapsnapshot`) : undefined;
    const timeoutMs = snapshotPath ? 120_000 : 5_000;
    const timeout = setTimeout(() => {
      server.removeListener('message', onSample);
      reject(new Error(`Standalone did not return a heap sample within ${timeoutMs} ms`));
    }, timeoutMs);
    function onSample(message) {
      if (message?.type !== 'public-page-soak-sample' || message.requestId !== requestId) {
        return;
      }
      clearTimeout(timeout);
      server.removeListener('message', onSample);
      resolveSample(message);
    }
    server.on('message', onSample);
    server.send({ type: 'public-page-soak-sample', forceGc, requestId, snapshotPath }, (error) => {
      if (!error) {
        return;
      }
      clearTimeout(timeout);
      server.removeListener('message', onSample);
      reject(error);
    });
  });
}
server.once('exit', (code, signal) => {
  fatal ??= `Standalone exited: ${code ?? signal}`;
});
const statuses = {};
let attempted = 0;
let skipped = 0;
let transportErrors = 0;
let invalidClimbBodies = 0;
const renderedClimbs = { html: 0, flight: 0 };
const unavailableClimbBodies = { beta: 0, related: 0 };
let peakOutstanding = 0;
const outstanding = new Set();
let sampler;
let producer;
let sampling = false;
let producerPaused = false;
let report;
async function takeQuiescentSample() {
  await Promise.allSettled(outstanding);
  const deadline = Date.now() + 15_000;
  let sample = await takeSample(false);
  while ((sample.guard?.active ?? 0) > 0 && Date.now() < deadline) {
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
    sample = await takeSample(false);
  }
  if (sample.guard?.active !== 0) {
    throw new Error('Standalone render work did not settle before the retention sample');
  }
  return takeSample(true);
}
try {
  const bootDeadline = Date.now() + 30_000;
  while (true) {
    if (fatal) {
      throw new Error(fatal);
    }
    try {
      const health = await fetch(`${origin}/api/health`, { redirect: 'error', signal: AbortSignal.timeout(1_000) });
      await health.body?.cancel();
      if (health.ok) {
        break;
      }
    } catch {}
    if (Date.now() > bootDeadline) {
      throw new Error('Standalone did not become healthy');
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 250));
  }
  await takeSample(false);
  process.stdout.write(
    JSON.stringify({ type: 'ready', origin, standalone: resolve(standalone), pid: server.pid, evidence }) + '\n',
  );
  let collectedRetentionBaseline = false;
  sampler = setInterval(async () => {
    // Leave the last sample to the final drain, even if the timer fires a
    // fraction of a second early and would otherwise write another snapshot.
    if (sampling || performance.now() >= endAt - 1_000) {
      return;
    }
    sampling = true;
    try {
      const forceGc =
        Boolean(snapshotDirectory) ||
        (!collectedRetentionBaseline && retentionBaselineDue(minutes, performance.now(), endAt));
      if (forceGc) {
        producerPaused = true;
      }
      const sample = forceGc ? await takeQuiescentSample() : await takeSample(false);
      if (forceGc) {
        collectedRetentionBaseline = true;
        producerPaused = false;
      }
      process.stdout.write(
        JSON.stringify({
          elapsedMinutes: Math.round((performance.now() - startedAt) / 60_000),
          attempted,
          statuses,
          transportErrors,
          invalidClimbBodies,
          renderedClimbs,
          unavailableClimbBodies,
          outstanding: outstanding.size,
          sample,
        }) + '\n',
      );
    } catch (error) {
      fatal ??= error instanceof Error ? error.message : String(error);
    } finally {
      producerPaused = false;
      sampling = false;
    }
  }, 60_000);
  const startedAt = performance.now();
  const endAt = startedAt + minutes * 60_000;
  producer = setInterval(() => {
    if (fatal || producerPaused || performance.now() >= endAt) {
      return;
    }
    if (outstanding.size >= maximumOutstanding) {
      skipped += 1;
      return;
    }
    const path = paths[attempted % paths.length];
    const sequence = attempted++;
    const flight = isFlightRequest(sequence, paths.length);
    const pending = fetchClimb(origin, path, flight, sequence)
      .then(async (response) => {
        const body = await response.text();
        statuses[response.status] = (statuses[response.status] ?? 0) + 1;
        if (response.status === 200) {
          if (isRenderedClimb(flight, response.headers.get('content-type'), body)) {
            renderedClimbs[flight ? 'flight' : 'html'] += 1;
          } else {
            invalidClimbBodies += 1;
          }
          if (renderedText(body, catalogue.frontDoor.beta.unavailable)) {
            unavailableClimbBodies.beta += 1;
          }
          if (
            renderedText(body, catalogue.frontDoor.similar.unavailable) ||
            renderedText(body, catalogue.frontDoor.similar.nearbyUnavailable)
          ) {
            unavailableClimbBodies.related += 1;
          }
        }
      })
      .catch(() => {
        transportErrors += 1;
      })
      .finally(() => outstanding.delete(pending));
    outstanding.add(pending);
    peakOutstanding = Math.max(peakOutstanding, outstanding.size);
  }, 60_000 / requestsPerMinute);
  while (performance.now() < endAt && !fatal) {
    await new Promise((resolveWait) => setTimeout(resolveWait, 500));
  }
  clearInterval(producer);
  clearInterval(sampler);
  await Promise.allSettled(outstanding);
  while (sampling) {
    await new Promise((resolveWait) => setTimeout(resolveWait, 10));
  }
  if (!fatal) {
    await takeQuiescentSample();
  }
  const finalWindow = samples.filter((sample) => sample.forcedGc && sample.timestamp >= Date.now() - 31 * 60_000);
  const retainedGrowthBytes =
    finalWindow.length > 1 ? finalWindow.at(-1).heapUsedBytes - finalWindow[0].heapUsedBytes : null;
  const distinctAttemptedPaths = Math.min(attempted, paths.length);
  const targetRequests = minutes * requestsPerMinute;
  const renderedFraction = renderedRateFraction(statuses, invalidClimbBodies, targetRequests);
  const passed =
    !fatal &&
    minutes >= 60 &&
    distinctAttemptedPaths >= 10_000 &&
    finalWindow.length >= 2 &&
    finalWindow.every((sample) => sample.guard?.active === 0) &&
    retainedGrowthBytes <= 64 * 1024 * 1024 &&
    transportErrors === 0 &&
    invalidClimbBodies === 0 &&
    renderedClimbs.html > 0 &&
    renderedClimbs.flight > 0 &&
    renderedFraction >= 0.9 &&
    !statuses[500] &&
    !statuses[502] &&
    unavailableClimbBodies.related < (statuses[200] ?? 0) * 0.5 &&
    withinRenderBudget(samples, statuses[200] ?? 0);
  report = {
    passed,
    minutes,
    requestsPerMinute,
    distinctPaths: paths.length,
    distinctAttemptedPaths,
    evidence,
    targetRequests,
    achievedRateFraction: attempted / targetRequests,
    renderedRateFraction: renderedFraction,
    attempted,
    skipped,
    statuses,
    transportErrors,
    invalidClimbBodies,
    renderedClimbs,
    unavailableClimbBodies,
    peakOutstanding,
    retainedGrowthBytes,
    fatal,
    samples,
    logsTail,
  };
  if (!passed) {
    process.exitCode = 1;
  }
} finally {
  clearInterval(producer);
  clearInterval(sampler);
  const shutdownStartedAt = Date.now();
  let forcedKill = false;
  const shutdown = new Promise((resolveExit) => {
    if (server.exitCode !== null || server.signalCode !== null) {
      resolveExit({ code: server.exitCode, signal: server.signalCode });
    } else {
      server.once('exit', (code, signal) => resolveExit({ code, signal }));
    }
  });
  server.kill('SIGTERM');
  const force = setTimeout(() => {
    forcedKill = true;
    server.kill('SIGKILL');
  }, 10_000);
  force.unref();
  const exit = await shutdown;
  clearTimeout(force);
  if (report) {
    report.shutdown = { ...exit, forcedKill, durationMs: Date.now() - shutdownStartedAt };
    report.passed &&= !forcedKill && exit.code === 143;
    await writeFile(output, JSON.stringify(report, null, 2));
    process.stdout.write(
      JSON.stringify({
        passed: report.passed,
        output,
        attempted,
        statuses,
        renderedClimbs,
        retainedGrowthBytes: report.retainedGrowthBytes,
        fatal: report.fatal,
        shutdown: report.shutdown,
      }) + '\n',
    );
    if (!report.passed) {
      process.exitCode = 1;
    }
  }
}
