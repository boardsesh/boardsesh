import { type Env, MAX_OUTPUT_SIZE, OUTPUT_FILE, PART_SIZE, sourceKey, VIDEO_ID } from './env';
import { valid } from './grants';

const denied = () => new Response(null, { status: 404 });

// Every extension OUTPUT_FILE allows.
const MIME_TYPES: Record<string, string> = {
  ts: 'video/mp2t',
  mp4: 'video/mp4',
  jpg: 'image/jpeg',
  m3u8: 'application/vnd.apple.mpegurl',
};

async function uploadPart(request: Request, env: Env, id: string, grant: string, file: string) {
  if (request.method !== 'PUT' || !request.body || !/^[1-9]\d?$/.test(file)) {
    return denied();
  }
  const session = await env.VIDEOS.getByName(id).uploadSession(grant);
  if (!session) {
    return denied();
  }
  const partNumber = Number(file);
  const size = Math.min(PART_SIZE, session.sizeBytes - (partNumber - 1) * PART_SIZE);
  if (size <= 0 || request.headers.get('content-length') !== String(size)) {
    return new Response(null, { status: 400 });
  }
  const multipart = env.SOURCES.resumeMultipartUpload(sourceKey(id), session.uploadId);
  const part = await multipart.uploadPart(partNumber, request.body);
  return new Response(null, { headers: { ETag: '"' + part.etag + '"' } });
}

async function unsatisfiable(bucket: R2Bucket, key: string, headers: Headers) {
  const object = await bucket.head(key);
  if (!object) {
    return denied();
  }
  headers.set('Content-Range', 'bytes */' + object.size);
  return new Response(null, { status: 416, headers });
}

async function read(request: Request, bucket: R2Bucket, key: string, type: string) {
  const headers = new Headers({
    'Content-Type': type,
    'Cache-Control': 'private, no-store',
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  if (request.method === 'HEAD') {
    const object = await bucket.head(key);
    if (!object) {
      return denied();
    }
    headers.set('Content-Length', String(object.size));
    return new Response(null, { headers });
  }
  if (request.method !== 'GET') {
    return denied();
  }
  const range = request.headers.get('range');
  if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) {
    return unsatisfiable(bucket, key, headers);
  }
  let object: R2ObjectBody | null;
  try {
    object = await bucket.get(key, range ? { range: request.headers } : {});
  } catch (error) {
    // R2 reports a seek past EOF with InvalidRange (10039).
    if (range && error instanceof Error && error.message.endsWith('(10039)')) {
      return unsatisfiable(bucket, key, headers);
    }
    throw error;
  }
  if (!object) {
    return denied();
  }
  if (
    range &&
    object.range &&
    'offset' in object.range &&
    object.range.offset !== undefined &&
    object.range.length !== undefined
  ) {
    const { offset, length } = object.range;
    headers.set('Content-Range', 'bytes ' + offset + '-' + (offset + length - 1) + '/' + object.size);
    headers.set('Content-Length', String(length));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set('Content-Length', String(object.size));
  return new Response(object.body, { headers });
}

export async function serveMedia(env: Env, request: Request, path: string[]) {
  if (path.length !== 6) {
    return denied();
  }
  const [role, id, generation, expires, token, file] = path;
  if (
    !VIDEO_ID.test(id) ||
    !VIDEO_ID.test(generation) ||
    !(await valid(env, path.slice(0, 4).join('/'), expires, token))
  ) {
    return denied();
  }
  if (role === 'part') {
    return uploadPart(request, env, id, generation, file);
  }
  if (role === 'source' && file === 'input') {
    return read(request, env.SOURCES, sourceKey(id), 'application/octet-stream');
  }
  if (!OUTPUT_FILE.test(file)) {
    return denied();
  }
  const key = [id, generation, file].join('/');
  if (role === 'output' && request.method === 'PUT' && request.body) {
    const length = Number(request.headers.get('content-length'));
    if (!Number.isSafeInteger(length) || length <= 0 || length > MAX_OUTPUT_SIZE) {
      return new Response(null, { status: 413 });
    }
    await env.PLAYBACK.put(key, request.body);
    return new Response(null, { status: 204 });
  }
  if (role !== 'play') {
    return denied();
  }
  return read(request, env.PLAYBACK, key, MIME_TYPES[file.slice(file.lastIndexOf('.') + 1)]);
}
