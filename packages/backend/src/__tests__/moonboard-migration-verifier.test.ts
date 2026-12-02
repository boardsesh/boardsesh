import { describe, expect, it, vi } from 'vite-plus/test';
import {
  createMoonBoardCredentialVerifier,
  MoonBoardVerificationRejected,
  MoonBoardVerificationUnavailable,
} from '../services/moonboard-migration-verifier';
import { RateLimitError } from '../utils/rate-limiter';
const NOW = 1_800_000_000;
const NAME_IDENTIFIER = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier';
function token(claims: Record<string, unknown> = {}) {
  return `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ Id: 'verified', Username: 'canonical', nbf: NOW - 5, exp: NOW + 1200, ...claims })).toString('base64url')}.signature`;
}
function reply(accessToken = token(), extra: Record<string, unknown> = {}) {
  return new Response(JSON.stringify({ accessToken, refreshToken: 'temporary-refresh', ...extra }), {
    headers: { 'content-type': 'application/json' },
  });
}
function verifier(fetcher: typeof fetch) {
  return createMoonBoardCredentialVerifier({ fetch: fetcher, now: () => NOW * 1000 });
}
describe('MoonBoard native password-grant verifier', () => {
  it('uses only the pinned proven form transport once and returns verified identity while discarding tokens', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(reply());
    const verify = verifier(fetcher);
    expect(await verify('name+&é', 'password+&é')).toEqual({ accountId: 'verified', username: 'canonical' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe('https://rest-v1.moonclimbing.com/_bs_api/v1/token?api-version=1.0');
    expect(init).toMatchObject({
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(Object.fromEntries(init?.body as URLSearchParams)).toEqual({
      username: 'name+&é',
      password: 'password+&é',
      clientid: 'com.board.bs',
      granttype: 'password',
    });
  });
  it('accepts optional matching name identifier and rejects disagreement', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(reply(token({ [NAME_IDENTIFIER]: 'verified' })))
      .mockResolvedValueOnce(reply(token({ [NAME_IDENTIFIER]: 'different' })));
    const verify = verifier(fetcher);
    expect(await verify('name', 'password')).toEqual({ accountId: 'verified', username: 'canonical' });
    await expect(verify('name', 'password')).rejects.toBeInstanceOf(MoonBoardVerificationUnavailable);
  });
  it('fails closed on malformed tokens, numeric identity, expired/far future expiry and future validity', async () => {
    const malformed = [
      reply('not-jwt'),
      reply(token({ Id: 42 })),
      reply(token({ Username: '' })),
      reply(token({ exp: NOW })),
      reply(token({ exp: NOW + 86401 })),
      reply(token({ nbf: NOW + 61 })),
      reply(token(), { unexpected: 'source-private' }),
    ];
    for (const response of malformed) {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response);
      await expect(verifier(fetcher)('name', 'password')).rejects.toBeInstanceOf(MoonBoardVerificationUnavailable);
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });
  it('does not retry failed grants and never copies upstream errors', async () => {
    for (const status of [400, 401, 403, 500]) {
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response('password=private token=private', { status }));
      try {
        await verifier(fetcher)('name', 'password');
        throw new Error('expected failure');
      } catch (error) {
        expect(error).toBeInstanceOf(status === 500 ? MoonBoardVerificationUnavailable : MoonBoardVerificationRejected);
        expect(String(error)).not.toContain('private');
      }
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error('private network details'));
    await expect(verifier(fetcher)('name', 'password')).rejects.toThrow(
      'MoonBoard account verification is temporarily unavailable',
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('propagates bounded provider retry delay without reading its private error body', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('private', { status: 429, headers: { 'retry-after': '7200' } }));
    await expect(verifier(fetcher)('name', 'password')).rejects.toMatchObject({ retryAfterSeconds: 7200 });
    const missing = vi.fn<typeof fetch>().mockResolvedValue(new Response('private', { status: 429 }));
    await expect(verifier(missing)('name', 'password')).rejects.toBeInstanceOf(RateLimitError);
  });
  it('caps both declared and streamed response size and rejects invalid content types', async () => {
    for (const response of [
      new Response('{}', { headers: { 'content-type': 'application/json', 'content-length': '65537' } }),
      new Response('x'.repeat(65537), { headers: { 'content-type': 'application/json' } }),
      new Response('{}', { headers: { 'content-type': 'text/html' } }),
    ]) {
      await expect(
        verifier(vi.fn<typeof fetch>().mockResolvedValue(response))('name', 'password'),
      ).rejects.toBeInstanceOf(MoonBoardVerificationUnavailable);
    }
  });
});
