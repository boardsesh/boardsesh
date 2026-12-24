import { afterEach, describe, expect, it, vi } from 'vitest';
import { DAY, PART_SIZE, UPLOAD_MS } from '../../infra/video/worker/env';
import { edit, fixture, id } from './fixtures/video-worker';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}));

afterEach(() => vi.restoreAllMocks());

const first = 'a'.repeat(PART_SIZE);
const size = PART_SIZE + 4;
const source = 'uploads/' + id;

/** An upload of two parts, with the first one there. */
async function halfway() {
  const worker = fixture();
  const urls = await worker.begin(size, edit);
  expect((await worker.put(urls[0], first)).status).toBe(200);
  return { ...worker, urls };
}

/** The next two parts are both in storage before the job hears of either. */
function storeTwoBeforeEitherIsWrittenDown({ multipart }: ReturnType<typeof fixture>['sources']) {
  const real = multipart.uploadPart.getMockImplementation()!;
  let release = () => {};
  const both = new Promise<void>((resolve) => {
    release = resolve;
  });
  let arrived = 0;
  const store: typeof real = async (partNumber, stream) => {
    const stored = await real(partNumber, stream);
    arrived += 1;
    if (arrived === 2) {
      release();
    }
    await both;
    return stored;
  };
  multipart.uploadPart.mockImplementationOnce(store).mockImplementationOnce(store);
}

describe('an upload that finishes without the app', () => {
  it('starts encoding when the last part lands, in whatever order they came', async () => {
    const { begin, put, reserve, send, sources, status } = fixture();
    const urls = await begin(size, edit);
    expect((await put(urls[1], 'tail')).status).toBe(200);
    expect(await status()).toEqual({ status: 'uploading' });
    expect((await reserve(size, edit)).uploadedParts).toEqual([2]);
    expect(send).not.toHaveBeenCalled();
    expect((await put(urls[0], first)).status).toBe(200);
    expect(await status()).toEqual({ status: 'processing' });
    expect(send).toHaveBeenCalledExactlyOnceWith(id);
    expect(sources.contents.get(source)).toBe(first + 'tail');
  });

  it('keeps both parts when two land at the same moment', async () => {
    const { begin, put, send, sources, status } = fixture();
    const urls = await begin(size);
    storeTwoBeforeEitherIsWrittenDown(sources);
    const answers = await Promise.all([put(urls[0], first), put(urls[1], 'tail')]);
    expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
    expect(await status()).toEqual({ status: 'processing' });
    expect(send).toHaveBeenCalledOnce();
    expect(sources.contents.get(source)).toBe(first + 'tail');
  });

  it('completes once when two copies of the last part land together', async () => {
    const { urls, put, send, sources, status } = await halfway();
    const answers = await Promise.all([put(urls[1], 'tail'), put(urls[1], 'tail'), put(urls[1], 'tail')]);
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200]);
    expect(await status()).toEqual({ status: 'processing' });
    expect(sources.multipart.complete).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
    expect(sources.contents.get(source)).toBe(first + 'tail');
  });

  it('puts the file together from one copy of a part that was sent twice at once', async () => {
    const { begin, put, sources, status } = fixture();
    const urls = await begin(size);
    storeTwoBeforeEitherIsWrittenDown(sources);
    const answers = await Promise.all([put(urls[0], first), put(urls[0], first)]);
    expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
    expect((await put(urls[1], 'tail')).status).toBe(200);
    expect(await status()).toEqual({ status: 'processing' });
    expect(sources.contents.get(source)).toBe(first + 'tail');
  });

  it('stores every copy under a number of its own, in the order of the parts', async () => {
    const { begin, job, put, sources } = fixture();
    const urls = await begin(size);
    const grant = new URL(urls[0]).pathname.split('/')[3];
    const [left, right] = await Promise.all([job.partSession(grant, 1), job.partSession(grant, 1)]);
    expect(left).not.toEqual(right);
    const { uploadPart } = sources.multipart;
    uploadPart.mockRejectedValue(new Error('Unavailable'));
    const sendOften = async (url: string, body: string, times: number) => {
      uploadPart.mockClear();
      await Promise.all(Array.from({ length: times }, () => put(url, body)));
      return uploadPart.mock.calls.map(([partNumber]) => partNumber);
    };
    const tails = await sendOften(urls[1], 'tail', 400);
    const firsts = await sendOften(urls[0], first, 3);
    expect(new Set(firsts).size).toBe(3);
    // There are 300, and a copy that fails takes two. Then they come round again,
    // when nobody can still be sending under them.
    expect(new Set(tails.slice(0, 150)).size).toBe(150);
    expect(Math.max(...firsts)).toBeLessThan(Math.min(...tails));
    // R2 takes numbers up to 10,000, and 250 MiB is 32 parts.
    expect((Math.max(...tails) / 2) * 32).toBeLessThanOrEqual(10_000);
    expect((await put(urls[1].replace(/2$/, '3'), 'tail')).status).toBe(404);
  });

  it('asks for the parts again when storage no longer has one of them', async () => {
    const { urls, put, call, send, reserve, sources, status, storage, restart } = await halfway();
    const { complete, uploadPart } = sources.multipart;
    complete.mockRejectedValueOnce(new Error('One or more of the specified parts could not be found. (10025)'));
    const before = Date.now();
    expect((await put(urls[1], 'tail')).status).toBe(200);
    expect(await status()).toEqual({ status: 'uploading' });
    expect((await reserve(size, edit)).uploadedParts).toEqual([]);
    expect((await call('finish')).status).toBe(404);
    // It keeps the time it had. An early alarm would take the upload away.
    expect(storage.setAlarm.mock.lastCall?.[0]).toBeGreaterThan(before + UPLOAD_MS - 60_000);
    await put(urls[0], first);
    await put(urls[1], 'tail');
    expect(await status()).toEqual({ status: 'processing' });
    expect(send).toHaveBeenCalledOnce();
    expect(sources.contents.get(source)).toBe(first + 'tail');
    // The numbers go on, so a copy from before cannot take the place of a new one.
    expect(new Set(uploadPart.mock.calls.map(([partNumber]) => partNumber)).size).toBe(4);
    expect(restart).not.toHaveBeenCalled();
  });

  it('accepts a copy that arrives while another one completes the upload', async () => {
    const { urls, put, sources } = await halfway();
    const { uploadPart } = sources.multipart;
    const real = uploadPart.getMockImplementation()!;
    uploadPart.mockImplementationOnce(async (partNumber, stream) => {
      expect((await put(urls[1], 'tail')).status).toBe(200);
      return real(partNumber, stream);
    });
    expect((await put(urls[1], 'tail')).status).toBe(200);
    await expect(uploadPart.mock.results.at(-2)?.value).rejects.toThrow('10024');
    // Anything else that goes wrong is worth another attempt by the phone.
    const other = await halfway();
    other.sources.multipart.uploadPart.mockRejectedValueOnce(new Error('Unavailable'));
    expect((await other.put(other.urls[1], 'tail')).status).toBe(503);
  });

  it('takes a part that is there already without storing it again, also after completion', async () => {
    const { urls, put, call, consume, sources, status, begin } = await halfway();
    const { uploadPart } = sources.multipart;
    const again = await put(urls[0], first);
    expect([again.status, again.headers.get('etag')]).toEqual([200, expect.stringMatching(/^"t{170}\d+"$/)]);
    expect(uploadPart).toHaveBeenCalledOnce();
    await put(urls[1], 'tail');
    // The pilot app needs a tag for every part before it asks to finish.
    const late = await put(urls[1], 'tail');
    expect([late.status, late.headers.get('etag')]).toEqual([200, '"complete"']);
    expect((await put(urls[1], 'longer')).status).toBe(400);
    expect(uploadPart).toHaveBeenCalledTimes(2);
    sources.contents.set(source, 'clip');
    await consume();
    expect(await status()).toMatchObject({ status: 'ready' });
    expect((await put((await begin(size, edit))[1], 'tail')).status).toBe(200);
    expect(await status()).toMatchObject({ status: 'ready' });
    await call('delete');
    expect((await put(urls[1], 'tail')).status).toBe(404);
  });

  it('answers a repeated begin with what is there, and refuses another file or edit', async () => {
    const { urls, put, reserve, call, sources } = await halfway();
    const repeated = await reserve(size, edit);
    expect(repeated.uploadedParts).toEqual([1]);
    // Links from either answer belong to the same upload.
    const [, again] = await Promise.all([put(urls[1], 'tail'), reserve(size, edit)]);
    expect(again.partUrls).toHaveLength(2);
    expect((await put(repeated.partUrls[1], 'tail')).status).toBe(200);
    expect((await reserve(size, edit)).uploadedParts).toEqual([1, 2]);
    expect(sources.multipart.complete).toHaveBeenCalledOnce();
    expect((await call('begin', { sizeBytes: size + 1, edit })).status).toBe(404);
    expect((await call('begin', { sizeBytes: size, edit: { ...edit, muted: false } })).status).toBe(404);
    expect((await call('begin', { sizeBytes: size })).status).toBe(404);
  });

  it('finds the finished file when the reply to completion was lost', async () => {
    const { urls, put, send, sources, status, storage, job } = await halfway();
    const { complete } = sources.multipart;
    const real = complete.getMockImplementation()!;
    complete.mockImplementationOnce(async (handles) => {
      await real(handles);
      throw new Error('Connection lost');
    });
    expect((await put(urls[1], 'tail')).status).toBe(200);
    expect(await status()).toEqual({ status: 'uploading' });
    expect(storage.setAlarm.mock.lastCall?.[0]).toBeLessThanOrEqual(Date.now() + 15_000);
    await job.alarm();
    expect(await status()).toEqual({ status: 'processing' });
    expect(complete).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
  });

  it('keeps trying to complete by itself, but not for ever', async () => {
    const { urls, put, sources, status, storage, job, begin, restart } = await halfway();
    sources.multipart.complete.mockRejectedValue(new Error('Unavailable'));
    expect((await put(urls[1], 'tail')).status).toBe(200);
    storage.setAlarm.mockClear();
    await job.alarm();
    expect(storage.setAlarm.mock.lastCall?.[0]).toBeGreaterThan(Date.now());
    expect(await status()).toEqual({ status: 'uploading' });
    expect(await begin(size, edit)).toHaveLength(2);
    // Later than the backend, which says that the upload expired after a day.
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + DAY);
    await job.alarm();
    expect(await status()).toEqual({ status: 'uploading' });
    vi.spyOn(Date, 'now').mockReturnValue(now + DAY + 3_600_000);
    await job.alarm();
    expect(await status()).toEqual({ status: 'deleted' });
    expect(restart).not.toHaveBeenCalled();
  });

  it('does not count a part it could not write down', async () => {
    const { urls, put, reserve, storage, status } = await halfway();
    const write = storage.put.getMockImplementation()!;
    // The first write gives the copy its number.
    storage.put.mockImplementationOnce(write).mockRejectedValueOnce(new Error('Unavailable'));
    expect((await put(urls[1], 'tail')).status).toBe(503);
    expect((await reserve(size, edit)).uploadedParts).toEqual([1]);
    expect((await put(urls[1], 'tail')).status).toBe(200);
    expect(await status()).toEqual({ status: 'processing' });
  });

  it('stays deleted when a delete races the last part', async () => {
    const { urls, put, call, consume, sources, status, transcode, job } = await halfway();
    const { uploadPart } = sources.multipart;
    const real = uploadPart.getMockImplementation()!;
    uploadPart.mockImplementationOnce(async (partNumber, stream) => {
      const stored = await real(partNumber, stream);
      await call('delete');
      return stored;
    });
    expect((await put(urls[1], 'tail')).status).toBe(404);
    expect(sources.multipart.complete).not.toHaveBeenCalled();

    const other = await halfway();
    const [, removed] = await Promise.all([other.put(other.urls[1], 'tail'), other.call('delete')]);
    expect(removed.status).toBe(200);
    await other.consume();
    expect(await other.status()).toEqual({ status: 'deleted' });
    expect(other.transcode).not.toHaveBeenCalled();
    expect(other.sources.contents.size).toBe(0);

    await consume();
    await job.alarm();
    expect(await status()).toEqual({ status: 'deleted' });
    expect(transcode).not.toHaveBeenCalled();
    expect((await call('begin', { sizeBytes: size, edit })).status).toBe(404);
  });

  it('finishes a part whose phone hung up after the last byte', async () => {
    const { urls, put, waitUntil, status } = await halfway();
    waitUntil.mockClear();
    void put(urls[1], 'tail');
    await vi.waitFor(() => expect(waitUntil).toHaveBeenCalledOnce());
    await waitUntil.mock.lastCall?.[0];
    expect(await status()).toEqual({ status: 'processing' });
  });
});
