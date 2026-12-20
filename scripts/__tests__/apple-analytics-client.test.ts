import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import {
  AppleAnalyticsClient,
  AppleAnalyticsError,
  appleApiUrl,
  type AnalyticsResource,
} from '../lib/apple-analytics-client.ts';

const api = 'https://api.appstoreconnect.apple.com';
const entry = (id: string): AnalyticsResource => ({
  id,
  type: 'analyticsReports',
  attributes: { name: 'App Crashes' },
});
const payload = gzipSync('Date\tCrashes\n2026-12-14\t5\n');
const segment = (overrides: Record<string, unknown> = {}): AnalyticsResource => ({
  id: 'segment',
  type: 'analyticsReportSegments',
  attributes: {
    url: 'https://reports.s3.us-west-2.amazonaws.com/report.csv.gz?signature=private',
    checksum: createHash('md5').update(payload).digest('hex'),
    sizeInBytes: payload.length,
    ...overrides,
  },
});

describe('Apple analytics API transport', () => {
  it('follows all API pages and uses the token only on the approved origin', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ data: [entry('first')], links: { next: `${api}/v1/next` } }))
      .mockResolvedValueOnce(Response.json({ data: [entry('second')], links: { next: null } }));
    const rows = await new AppleAnalyticsClient('secret', fetcher).collection('/v1/reports', 'analyticsReports');
    expect(rows.map((item) => item.id)).toEqual(['first', 'second']);
    expect(fetcher.mock.calls[1][0]).toBe(`${api}/v1/next`);
    for (const [, options] of fetcher.mock.calls) {
      expect(options?.headers).toMatchObject({ Authorization: 'Bearer secret' });
      expect(options?.redirect).toBe('error');
      expect(options?.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it.each(['https://other.example/v1/reports', '//other.example/v1/reports', '/v2/reports'])(
    'rejects API destination %s',
    (url) => {
      expect(() => appleApiUrl(url)).toThrow('approved API origin');
    },
  );

  it('refuses hostile next links before sending the token', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ data: [], links: { next: 'https://other.example/v1/next' } }));
    await expect(
      new AppleAnalyticsClient('secret', fetcher).collection('/v1/reports', 'analyticsReports'),
    ).rejects.toThrow('approved API origin');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403])('exposes HTTP %s as an unavailable coverage state', async (status) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('private error body', { status }));
    const request = new AppleAnalyticsClient('secret', fetcher).collection('/v1/reports', 'analyticsReports');
    await expect(request).rejects.toMatchObject({ state: status === 403 ? 'forbidden' : 'authentication-failed' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('bounds retries for temporary GET failures', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('', { status: 429 }))
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(Response.json({ data: [] }));
    const pause = vi.fn(async () => {});
    await expect(
      new AppleAnalyticsClient('secret', fetcher, pause).collection('/v1/reports', 'analyticsReports'),
    ).resolves.toEqual([]);
    expect(pause.mock.calls).toEqual([[1000], [2000]]);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('never retries a report-creation POST with an uncertain outcome', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('', { status: 503 }));
    await expect(new AppleAnalyticsClient('secret', fetcher).initialize('6761350784')).rejects.toThrow('HTTP 503');
    expect(fetcher).toHaveBeenCalledTimes(1);
    const body = fetcher.mock.calls[0][1]?.body;
    expect(typeof body).toBe('string');
    if (typeof body !== 'string') {
      throw new Error('Expected a JSON request body.');
    }
    expect(JSON.parse(body)).toMatchObject({
      data: { attributes: { accessType: 'ONGOING' }, relationships: { app: { data: { id: '6761350784' } } } },
    });
  });

  it('rejects repeated pages and resources rather than double counting', async () => {
    const cycle = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => Response.json({ data: [], links: { next: '/v1/reports' } }));
    await expect(
      new AppleAnalyticsClient('secret', cycle).collection('/v1/reports', 'analyticsReports'),
    ).rejects.toThrow('repeated a page');
    const repeated = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ data: [entry('same')], links: { next: '/v1/next' } }))
      .mockResolvedValueOnce(Response.json({ data: [entry('same')] }));
    await expect(
      new AppleAnalyticsClient('secret', repeated).collection('/v1/reports', 'analyticsReports'),
    ).rejects.toThrow('repeated a resource');
  });

  it('fails when pagination exceeds its budget', async () => {
    let page = 0;
    const fetcher = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => Response.json({ data: [], links: { next: `/v1/page-${++page}` } }));
    await expect(
      new AppleAnalyticsClient('secret', fetcher).collection('/v1/start', 'analyticsReports'),
    ).rejects.toThrow('20 pages');
    expect(fetcher).toHaveBeenCalledTimes(20);
  });

  it('rejects invalid JSON and unexpected resource types', async () => {
    const invalid = vi.fn<typeof fetch>().mockResolvedValue(new Response('not json'));
    await expect(
      new AppleAnalyticsClient('secret', invalid).collection('/v1/reports', 'analyticsReports'),
    ).rejects.toThrow('invalid JSON');
    const wrongType = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ data: [{ ...entry('first'), type: 'apps' }] }));
    await expect(
      new AppleAnalyticsClient('secret', wrongType).collection('/v1/reports', 'analyticsReports'),
    ).rejects.toThrow('Invalid Apple');
  });
});

describe('Apple analytics segment downloads', () => {
  it('verifies compressed size/MD5, decompresses and never forwards API authorization', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(payload));
    const report = await new AppleAnalyticsClient('secret', fetcher).download(segment());
    expect(report).toBe('Date\tCrashes\n2026-12-14\t5\n');
    expect(fetcher.mock.calls[0][1]).not.toHaveProperty('headers');
    expect(fetcher.mock.calls[0][1]?.redirect).toBe('error');
  });

  it.each([
    'http://reports.s3.us-west-2.amazonaws.com/a',
    'https://127.0.0.1/a',
    'https://other.example/a',
    'https://user:password@reports.apple.com/a',
    'https://reports.apple.com:8443/a',
  ])('refuses download URL %s', async (url) => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(new AppleAnalyticsClient('secret', fetcher).download(segment({ url }))).rejects.toThrow(
      'not approved',
    );
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('does not reveal signed URLs from transport exceptions', async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error('signature=private'));
    const failure = await new AppleAnalyticsClient('secret', fetcher)
      .download(segment())
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AppleAnalyticsError);
    expect((failure as Error).message).not.toContain('private');
  });

  it.each([
    [{ checksum: '0'.repeat(32) }, 'checksum verification'],
    [{ sizeInBytes: payload.length + 1 }, 'size or checksum'],
    [{ sizeInBytes: payload.length - 1 }, 'declared size'],
    [{ checksum: 'a'.repeat(64) }, 'unsupported format'],
    [{ sizeInBytes: 21 * 1024 * 1024 }, '20 MiB'],
  ])('fails closed on a damaged or unsupported segment %j', async (overrides, message) => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => new Response(payload));
    await expect(new AppleAnalyticsClient('secret', fetcher).download(segment(overrides))).rejects.toThrow(message);
  });

  it('rejects a checksum-valid non-gzip payload', async () => {
    const invalid = Buffer.from('not gzip');
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(invalid));
    await expect(
      new AppleAnalyticsClient('secret', fetcher).download(
        segment({
          checksum: createHash('md5').update(invalid).digest('hex'),
          sizeInBytes: invalid.length,
        }),
      ),
    ).rejects.toThrow('valid bounded gzip');
  });
});
