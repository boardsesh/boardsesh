/// <reference types="node" />

/**
 * Local hosted video: the real Worker, storage, queue and FFmpeg encoder on this machine.
 *
 *   vp run dev:video                  # start it, then follow the printed next step
 *   vp run dev:video -- --port 8790   # another port
 *   vp run dev:video -- --user <id>   # let another local account upload (repeatable)
 *
 * Every hop needs HTTPS with a certificate phones already trust, so this uses the
 * machine's Tailscale name. Docker must be running. Generated files, clips and the
 * local secret stay in .boardsesh/video, which git ignores.
 */

import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  localEncoderDockerfile,
  localWranglerConfig,
  splitCertificate,
  type VideoWranglerConfig,
} from './lib/dev-video-config';
import { resolveTailscaleHostname } from './lib/tailscale-hostname';

const ROOT_DIR = resolve(import.meta.dirname, '..');
const SOURCE_DIR = join(ROOT_DIR, 'infra/video');
const STATE_DIR = join(ROOT_DIR, '.boardsesh/video');
const WRANGLER = 'wrangler@4.177.0';
// The Mac app ships its CLI inside the bundle and does not put it on PATH.
const MAC_APP_TAILSCALE = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
const TAILSCALE = existsSync(MAC_APP_TAILSCALE) ? MAC_APP_TAILSCALE : 'tailscale';
const SEEDED_TEST_USER = '00000000-0000-0000-0000-000000000001';

function run(command: string, args: string[]): string {
  return execFileSync(command, args, { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] });
}

/** Keep one secret between runs, so clips and grants made earlier stay valid. */
function readOrCreateSecret(path: string): string {
  const existing = existsSync(path) && /^HOSTED_BETA_SERVICE_TOKEN=(\S{32,})$/m.exec(readFileSync(path, 'utf8'));
  if (existing) {
    return existing[1];
  }
  const secret = randomBytes(32).toString('hex');
  writeFileSync(path, `HOSTED_BETA_SERVICE_TOKEN=${secret}\n`, { mode: 0o600 });
  return secret;
}

function main(): void {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((argument) => argument !== '--'),
    options: { port: { type: 'string', default: '8788' }, user: { type: 'string', multiple: true, default: [] } },
  });
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error(`--port must be 1024 to 65535, got ${values.port}`);
  }

  const { hostname, source, reason } = resolveTailscaleHostname(TAILSCALE);
  if (source === 'fallback') {
    throw new Error(`Hosted video needs a Tailscale name for HTTPS: ${reason}`);
  }
  const address = run(TAILSCALE, ['ip', '-4']).trim().split('\n')[0];
  run('docker', ['info', '--format', '{{.ServerVersion}}']);

  const encoderDir = join(STATE_DIR, 'encoder');
  const certFile = join(STATE_DIR, 'tls.crt');
  const keyFile = join(STATE_DIR, 'tls.key');
  const origin = `https://${hostname}:${port}`;
  mkdirSync(STATE_DIR, { recursive: true });

  // On stdout, because the macOS app is sandboxed and cannot write to most folders.
  const { certificate, key } = splitCertificate(run(TAILSCALE, ['cert', '--cert-file=-', '--key-file=-', hostname]));
  writeFileSync(certFile, certificate);
  writeFileSync(keyFile, key, { mode: 0o600 });

  rmSync(encoderDir, { recursive: true, force: true });
  cpSync(join(SOURCE_DIR, 'encoder'), encoderDir, { recursive: true });
  const dockerfile = readFileSync(join(SOURCE_DIR, 'encoder/Dockerfile'), 'utf8');
  writeFileSync(join(encoderDir, 'Dockerfile'), localEncoderDockerfile(dockerfile, { name: hostname, address }));

  const configFile = join(STATE_DIR, 'wrangler.json');
  const production = JSON.parse(readFileSync(join(SOURCE_DIR, 'wrangler.json'), 'utf8')) as VideoWranglerConfig;
  const config = localWranglerConfig(production, {
    origin,
    port,
    main: relative(STATE_DIR, join(SOURCE_DIR, production.main)),
    dockerfile: './encoder/Dockerfile',
  });
  writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);

  const secret = readOrCreateSecret(join(STATE_DIR, '.dev.vars'));
  const backendEnv = join(STATE_DIR, 'backend.env');
  const uploaders = [SEEDED_TEST_USER, ...values.user];
  writeFileSync(
    backendEnv,
    [
      'HOSTED_BETA_ENABLED=true',
      `HOSTED_BETA_USER_IDS=${uploaders.join(',')}`,
      `HOSTED_BETA_WORKER_URL=${origin}`,
      `HOSTED_BETA_SERVICE_TOKEN=${secret}`,
      '',
    ].join('\n'),
    { mode: 0o600 },
  );

  console.info(`[dev:video] Worker: ${origin}`);
  console.info('[dev:video] Next, start the database and backend in a second terminal:');
  console.info(`  set -a; . ${relative(process.cwd(), backendEnv)}; set +a; vp run dev`);
  console.info(
    '[dev:video] For phone tests, start Metro on the video client branch using the "[dev] Backend:" address.',
  );
  console.info('  EXPO_PUBLIC_BACKEND_URL=<that address> vp run dev:mobile');
  console.info('[dev:video] Then turn on Private beta videos in Settings > Developer > Feature Flags.');

  const wrangler = spawn(
    'vp',
    [
      'dlx',
      WRANGLER,
      'dev',
      '--config',
      configFile,
      '--https-cert-path',
      certFile,
      '--https-key-path',
      keyFile,
      '--persist-to',
      join(STATE_DIR, 'state'),
    ],
    { cwd: ROOT_DIR, stdio: 'inherit', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } },
  );
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => wrangler.kill(signal));
  }
  wrangler.on('exit', (code) => process.exit(code ?? 1));
}

try {
  main();
} catch (error) {
  console.error(`[dev:video] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
