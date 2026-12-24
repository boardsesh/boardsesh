import { parseEdit } from './edit';
import { type Env, isStrong, MAX_SIZE, VIDEO_ID } from './env';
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
      const {
        sizeBytes,
        edit: requested,
        portraitOnly,
      } = await request.json<{ sizeBytes: number; edit?: unknown; portraitOnly?: unknown }>();
      const edit = parseEdit(requested);
      if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_SIZE || edit === undefined) {
        return null;
      }
      return job.begin(id, sizeBytes, edit, portraitOnly === true);
    }
    // The pilot screens still ask. The last part has usually done it already.
    case 'finish':
      return job.finish();
    case 'status':
      return job.status();
    case 'playback':
      return job.playback();
    // A take-down that can be undone. The files stay.
    case 'hide':
      return job.setHidden(true);
    case 'show':
      return job.setHidden(false);
    case 'delete':
      return job.discard(id);
    default:
      return null;
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.origin !== env.WORKER_ORIGIN || !isStrong(env.HOSTED_BETA_SERVICE_TOKEN)) {
      return new Response(null, { status: 503 });
    }
    const path = url.pathname.slice(1).split('/');
    try {
      if (path[0] !== 'internal') {
        const answer = serveMedia(env, request, path);
        if (path[0] === 'part') {
          // A phone can hang up once its last byte is out. The part still counts.
          ctx.waitUntil(answer.catch(() => undefined));
        }
        return await answer;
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
