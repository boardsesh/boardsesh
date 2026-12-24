import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import {
  localEncoderDockerfile,
  localSecrets,
  localWranglerConfig,
  splitCertificate,
  type VideoWranglerConfig,
} from './lib/dev-video-config';

const VIDEO_DIR = resolve(import.meta.dirname, '../infra/video');
const production = JSON.parse(readFileSync(resolve(VIDEO_DIR, 'wrangler.json'), 'utf8')) as VideoWranglerConfig;
const dockerfile = readFileSync(resolve(VIDEO_DIR, 'encoder/Dockerfile'), 'utf8');
const host = { name: 'laptop.example.ts.net', address: '100.64.0.1' };

describe('dev:video', () => {
  it('drops the public route and points every grant at this machine', () => {
    const origin = 'https://laptop.example.ts.net:8788';
    const config = localWranglerConfig(production, {
      origin,
      port: 8788,
      main: '../../infra/video/worker/index.ts',
      dockerfile: './encoder/Dockerfile',
    });

    expect(config).not.toHaveProperty('routes');
    expect(JSON.stringify(config)).not.toContain('boardsesh.com');
    expect(config.vars.WORKER_ORIGIN).toBe(origin);
    expect(config.r2_buckets).toEqual(production.r2_buckets);
    expect(config.queues).toEqual(production.queues);
  });

  it('adds the hostname as root and still runs the encoder as the production user', () => {
    const local = localEncoderDockerfile(dockerfile, host);

    expect(local).toContain('USER 0:0');
    expect(local).toContain("echo '100.64.0.1 laptop.example.ts.net' >> /etc/hosts");
    expect(local).toContain('setpriv --reuid=65534 --regid=65534 --clear-groups python3 -B server.py');
    expect(local.split('\n')).toHaveLength(dockerfile.split('\n').length);
  });

  it('refuses a Dockerfile or host it cannot edit safely', () => {
    expect(() => localEncoderDockerfile('FROM scratch\n', host)).toThrow('USER uid:gid');
    expect(() => localEncoderDockerfile(dockerfile, { ...host, name: "a'; rm -rf /" })).toThrow('plain hostname');
  });

  it('makes both secrets once, also for a folder from before the second one', () => {
    const token = `HOSTED_BETA_SERVICE_TOKEN=${'a'.repeat(64)}`;
    let made = 0;
    const create = () => String(++made).repeat(64);
    const first = localSecrets('', create);
    expect(first).toBe(`HOSTED_BETA_SERVICE_TOKEN=${'1'.repeat(64)}\nHOSTED_BETA_PLAYBACK_KEY=${'2'.repeat(64)}\n`);
    expect(localSecrets(first, create)).toBe(first);
    expect(localSecrets(`${token}\n`, create)).toBe(`${token}\nHOSTED_BETA_PLAYBACK_KEY=${'3'.repeat(64)}\n`);
    expect(localSecrets(`${token}\nHOSTED_BETA_PLAYBACK_KEY=short\n`, create)).toContain('4'.repeat(64));
  });

  it('separates the certificate chain from the key', () => {
    const block = (kind: string, body: string) => `-----BEGIN ${kind}-----\n${body}\n-----END ${kind}-----`;
    const leaf = block('CERTIFICATE', 'leaf');
    const issuer = block('CERTIFICATE', 'issuer');
    const key = block('EC PRIVATE KEY', 'key');

    expect(splitCertificate(`${leaf}\n${issuer}\n${key}\n`)).toEqual({
      certificate: `${leaf}\n${issuer}\n`,
      key: `${key}\n`,
    });
    expect(() => splitCertificate(leaf)).toThrow('one key');
  });
});
