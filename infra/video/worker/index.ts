import { parseEdit } from './edit';
import { type Env, MAX_SIZE, VIDEO_ID } from './env';
import { equal } from './grants';
import { serveMedia } from './media';
export { VideoJob } from './job';

async function internal(env: Env, request: Request, path: string[]) {
  const [, resource, id, action] = path;
  if (
    path.length !== 4 ||
    resource !== 'videos' ||
    !VIDEO_ID.test(id) ||
    request.method !== 'POST' ||
    !equal(request.headers.get('Authorization') ?? '', 'Bearer ' + env.HOSTED_BETA_SERVICE_TOKEN)
  ) {
    return null;
  }
  const job = env.VIDEOS.getByName(id);
  switch (action) {
    case 'begin': {
      const { sizeBytes, edit: requested } = await request.json<{ sizeBytes: number; edit?: unknown }>();
      const edit = parseEdit(requested);
      if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_SIZE || edit === undefined) {
        return null;
      }
      return job.begin(id, sizeBytes, edit);
    }
    case 'finish': {
      const { etags } = await request.json<{ etags: string[] }>();
      if (
        !Array.isArray(etags) ||
        !etags.every((tag) => typeof tag === 'string' && tag.length > 0 && tag.length <= 512)
      ) {
        return null;
      }
      return job.finish(etags);
    }
    case 'status':
      return job.status();
    case 'playback':
      return job.playback();
    case 'delete':
      return job.discard(id);
    default:
      return null;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (
      url.origin !== env.WORKER_ORIGIN ||
      !env.HOSTED_BETA_SERVICE_TOKEN ||
      env.HOSTED_BETA_SERVICE_TOKEN.length < 32
    ) {
      return new Response(null, { status: 503 });
    }
    const path = url.pathname.slice(1).split('/');
    try {
      if (path[0] !== 'internal') {
        return await serveMedia(env, request, path);
      }
      const result = await internal(env, request, path);
      if (!result) {
        return new Response(null, { status: 404 });
      }
      return Response.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
    } catch {
      // Do not report URLs containing grants or exceptions containing object names.
      return new Response(null, { status: 503 });
    }
  },
  async queue(batch, env) {
    for (const message of batch.messages) {
      if (!VIDEO_ID.test(message.body)) {
        throw new Error('Invalid video ID');
      }
      await env.VIDEOS.getByName(message.body).processVideo();
      message.ack();
    }
  },
} satisfies ExportedHandler<Env, string>;
