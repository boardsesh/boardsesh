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

// Every request stores its bytes under a part number of its own. A phone can send
// the same part twice at once, and R2 then keeps only the copy it stored last,
// which need not be the one we heard about last. Completion names the first copy
// of each part, and R2 drops the rest. R2 allows 10,000 numbers, with gaps.
const COPIES = 300;
const storedAs = (part: number) => (part - 1) * COPIES + 1 + Math.floor(Math.random() * COPIES);

async function storePart(env: Env, id: string, grant: string, part: number, request: Request) {
  if (!request.body) {
    return denied();
  }
  const job = env.VIDEOS.getByName(id);
  const upload = await job.partSession(grant, part);
  if (!upload) {
    return denied();
  }
  const size = Math.min(PART_SIZE, upload.sizeBytes - (part - 1) * PART_SIZE);
  if (size <= 0 || request.headers.get('content-length') !== String(size)) {
    return new Response(null, { status: 400 });
  }
  const accepted = (etag: string) => new Response(null, { headers: { ETag: '"' + etag + '"' } });
  if (upload.etag !== undefined) {
    await request.body.pipeTo(new WritableStream());
    return accepted(upload.etag);
  }
  try {
    const { partNumber, etag } = await env.SOURCES.resumeMultipartUpload(sourceKey(id), upload.uploadId).uploadPart(
      storedAs(part),
      request.body,
    );
    return (await job.recordPart(part, { partNumber, etag })) ? accepted(etag) : denied();
  } catch (error) {
    // Another copy of this part may have completed the upload in the meantime,
    // and R2 takes nothing after that.
    const now = await job.partSession(grant, part);
    if (!now) {
      return denied();
    }
    if (now.etag === undefined) {
      throw error;
    }
    return accepted(now.etag);
  }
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
    return request.method === 'PUT' && /^[1-9]\d?$/.test(file)
      ? storePart(env, id, generation, Number(file), request)
      : denied();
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
