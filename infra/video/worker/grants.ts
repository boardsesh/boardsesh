import type { Env } from './env';

const encoder = new TextEncoder();

function hex(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

type Role = 'play' | 'source' | 'output' | 'part';

// Scope every grant to a single operation and generation. Signing the directory
// lets HLS players resolve nested playlists and segments as relative URLs.
async function signature(env: Env, directory: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(env.HOSTED_BETA_SERVICE_TOKEN),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode('beta-v1/' + directory)));
}

export function equal(left: string, right: string) {
  const first = encoder.encode(left);
  const second = encoder.encode(right);
  return first.length === second.length && crypto.subtle.timingSafeEqual(first, second);
}

export async function issue(env: Env, role: Role, id: string, generation: string, lifetimeMs: number) {
  const directory = [role, id, generation, Date.now() + lifetimeMs].join('/');
  return [env.WORKER_ORIGIN, directory, await signature(env, directory)].join('/');
}

export async function valid(env: Env, directory: string, expires: string, token: string) {
  return /^\d{13}$/.test(expires) && Date.now() < Number(expires) && equal(await signature(env, directory), token);
}
