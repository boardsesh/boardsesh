import type { Edit } from './edit';
import { type Env, ATTEMPT_MS, OUTPUT_FILE } from './env';
import { issue } from './grants';
import { listPlaybackObjects } from './playback';

const REJECTIONS = ['too_long', 'too_large', 'unreadable', 'no_video', 'timeout'] as const;
/** Why there is no video. Internal is ours: retries ran out, or a part went missing. */
export type FailureReason = (typeof REJECTIONS)[number] | 'internal';

/** The displayed size, length and sound of the largest rendition. */
export type Media = { width: number; height: number; durationMs: number; hasAudio: boolean };
type Outcome = { status: 'ready'; media: Media } | { status: 'failed'; reason: FailureReason };

function parseMedia(input: unknown): Media | null {
  const { width, height, durationMs, hasAudio } = (input ?? {}) as Record<string, unknown>;
  const isCount = (count: unknown): count is number => Number.isSafeInteger(count) && Number(count) > 0;
  if (!isCount(width) || !isCount(height) || !isCount(durationMs) || typeof hasAudio !== 'boolean') {
    return null;
  }
  return { width, height, durationMs, hasAudio };
}

async function waitUntilReady(port: Fetcher) {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const response = await port.fetch('http://container/health', { signal: AbortSignal.timeout(1000) });
      await response.body?.cancel();
      if (response.ok) {
        return;
      }
    } catch {
      // A running microVM may still be starting its HTTP server.
    }
    await scheduler.wait(250);
  }
  throw new Error('Encoder not ready');
}

export async function encode(
  env: Env,
  container: Container,
  id: string,
  generation: string,
  wanted: { edit: Edit | null; portraitOnly: boolean },
): Promise<Outcome> {
  if (container.running) {
    await container.destroy();
  }
  container.start({
    image: container.images.base,
    instance: 'standard-3',
    enableInternet: true,
    env: { WORKER_ORIGIN: env.WORKER_ORIGIN },
  });
  try {
    await container.setInactivityTimeout(ATTEMPT_MS);
    const port = container.getTcpPort(8080);
    await waitUntilReady(port);
    const sourceUrl = (await issue(env, 'source', id, generation, ATTEMPT_MS)) + '/input';
    const outputBaseUrl = await issue(env, 'output', id, generation, ATTEMPT_MS);
    const response = await port.fetch('http://container/encode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(ATTEMPT_MS),
      body: JSON.stringify({ sourceUrl, outputBaseUrl, ...wanted }),
    });
    if (response.status === 422) {
      const { reason } = await response.json<{ reason?: unknown }>();
      return { status: 'failed', reason: REJECTIONS.find((known) => known === reason) ?? 'internal' };
    }
    if (!response.ok) {
      throw new Error('Encoder unavailable');
    }
    const { files, media: described } = await response.json<{ files: unknown; media: unknown }>();
    const media = parseMedia(described);
    if (
      !media ||
      !Array.isArray(files) ||
      files.length > 128 ||
      !['master.m3u8', 'poster.jpg', 'poster-small.jpg', 'video-720.mp4'].every((name) => files.includes(name)) ||
      // Readers work out from the size alone whether the larger MP4 exists.
      files.includes('video-1080.mp4') !== Math.min(media.width, media.height) > 720 ||
      !files.some((name: unknown) => typeof name === 'string' && name.endsWith('.ts')) ||
      !files.every((name: unknown) => typeof name === 'string' && OUTPUT_FILE.test(name))
    ) {
      throw new Error('Invalid output manifest');
    }
    // Each attempt has a unique prefix. Verify the complete set before granting reads.
    const prefix = id + '/' + generation + '/';
    const objects = await listPlaybackObjects(env.PLAYBACK, prefix);
    const verified = new Set(objects.filter((object) => object.size > 0).map((object) => object.key));
    if (!files.every((name: string) => verified.has(prefix + name))) {
      throw new Error('Missing output');
    }
    return { status: 'ready', media };
  } finally {
    if (container.running) {
      await container.destroy();
    }
  }
}
