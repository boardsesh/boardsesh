import { type Env, ATTEMPT_MS, OUTPUT_FILE } from './env';
import { issue } from './grants';
import { listPlaybackObjects } from './playback';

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

export async function encode(env: Env, container: Container, id: string, generation: string) {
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
      body: JSON.stringify({ sourceUrl, outputBaseUrl }),
    });
    if (response.status === 422) {
      return 'failed';
    }
    if (!response.ok) {
      throw new Error('Encoder unavailable');
    }
    const { files } = await response.json<{ files: unknown }>();
    if (
      !Array.isArray(files) ||
      files.length > 128 ||
      !files.includes('master.m3u8') ||
      !files.includes('poster.jpg') ||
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
    return 'ready';
  } finally {
    if (container.running) {
      await container.destroy();
    }
  }
}
