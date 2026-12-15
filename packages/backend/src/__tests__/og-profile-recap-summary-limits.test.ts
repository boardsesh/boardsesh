/**
 * `/og/profile-recap/summary` before any database work: the refusals that must
 * be the family's one 404 on the summary and the image alike, and who a read is
 * counted against. The loaders and the limiter are stubbed; the gate itself is
 * covered against the real database in `og-profile-recap-summary.test.ts`.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

const { limiter, loadSummary, loadCard } = vi.hoisted(() => ({
  limiter: vi.fn(async (_identity: string, _operation: string, _max: number, _windowMs: number) => {}),
  loadSummary: vi.fn(),
  loadCard: vi.fn(),
}));
vi.mock('../utils/redis-rate-limiter', () => ({ checkRateLimitRedis: limiter }));
vi.mock('../services/og-family/load-profile-recap', () => ({
  loadProfileRecapSummary: loadSummary,
  loadProfileRecapCard: loadCard,
}));

import { handleOgProfileRecap, handleOgProfileRecapSummary } from '../handlers/og-family';
import { createProfileRecapLink } from '../services/og-family/profile-recap-link';
import { RECAP_SUMMARY_CALLER_HEADER, verifyRecapSummaryCaller } from '../services/og-family/recap-summary-caller';
import { RateLimitError } from '../utils/rate-limiter';

const NOW = Date.parse('2026-12-15T12:00:00Z');
const CLIMBER = 'recap-limits-climber';
const PUBLIC_QUERY = { userId: CLIMBER, month: '2026-11', timeZone: 'Europe/Amsterdam' };

// www's own vector (`recap-summary-caller.test.ts` in packages/web builds the
// same strings): secret `recap-caller-test-secret`, issued at 1767225600, for
// the visitor limit key `203.0.113.7`, and for a read with no visitor.
const VECTOR_SECRET = 'recap-caller-test-secret';
const VECTOR_ISSUED_AT_MS = 1767225600_000;
const VECTOR_VISITOR_TAG = 'vuVEocS-0Q_PguLXQFa9Yf';
const VECTOR_WITH_VISITOR = `v1.1767225600.${VECTOR_VISITOR_TAG}.8IreAvWM60fCht1ZosPBDl_UCia5qYlE69B96RAi7oI`;
const VECTOR_WITHOUT_VISITOR = 'v1.1767225600.-.Jaa4ICr9CqRaaCMSzLXLBjz_wHiDrE7WixlyiwKNFlg';

type Answer = { statusCode: number; body: string | undefined; headers: Record<string, unknown> };

async function call(
  handler: typeof handleOgProfileRecapSummary,
  query: Record<string, string>,
  headers: Record<string, string> = {},
): Promise<Answer> {
  const answer: Answer = { statusCode: 0, body: undefined, headers: {} };
  const res = {
    writeHead(status: number, written?: Record<string, unknown>) {
      answer.statusCode = status;
      Object.assign(answer.headers, written ?? {});
    },
    end(body?: string | Buffer) {
      answer.body = body === undefined ? undefined : String(body);
    },
    setHeader(name: string, value: unknown) {
      answer.headers[name] = value;
    },
  };
  const req = { method: 'GET', headers, socket: { remoteAddress: '10.0.0.9' } } as unknown as IncomingMessage;
  const url = new URL(`http://localhost/og?${new URLSearchParams(query).toString()}`);
  await handler(req, res as unknown as ServerResponse, url);
  return answer;
}

function signedQuery(now: number): Record<string, string> {
  const link = createProfileRecapLink(
    { userId: CLIMBER, month: '2026-11', timeZone: 'Europe/Amsterdam', boardType: null },
    now,
  );
  if (!link) {
    throw new Error('expected a link');
  }
  return Object.fromEntries(new URL(link.url).searchParams);
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.stubEnv('NEXTAUTH_SECRET', VECTOR_SECRET);
  limiter.mockReset();
  limiter.mockResolvedValue(undefined);
  loadSummary.mockReset();
  loadSummary.mockResolvedValue({
    displayName: 'Marco',
    month: '2026-11',
    sends: 3,
    climbingDays: 2,
    soFar: false,
    profilePublic: true,
  });
  loadCard.mockReset();
  loadCard.mockResolvedValue(null);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('refusals before any read', () => {
  const fresh = () => signedQuery(NOW);
  const refusals: Array<[string, () => Record<string, string>]> = [
    ['an expired signature', () => signedQuery(NOW - 25 * 60 * 60 * 1000)],
    [
      'an altered signature',
      () => ({ ...fresh(), sig: `${fresh().sig.slice(0, 42)}${fresh().sig.endsWith('A') ? 'B' : 'A'}` }),
    ],
    ['a signature for another month', () => ({ ...fresh(), month: '2026-10' })],
    ['a signature for another climber', () => ({ ...fresh(), userId: 'someone-else' })],
    ['a signature for another zone', () => ({ ...fresh(), timeZone: 'UTC' })],
    ['a signature with a board added', () => ({ ...fresh(), boardType: 'kilter' })],
    ['an expiry pushed out', () => ({ ...fresh(), exp: String(Number(fresh().exp) + 60) })],
    ['a signature without its expiry', () => ({ ...PUBLIC_QUERY, sig: fresh().sig })],
    ['an expiry without its signature', () => ({ ...PUBLIC_QUERY, exp: fresh().exp })],
    ['a malformed signature', () => ({ ...fresh(), sig: 'short' })],
    ['a month that has not started', () => ({ ...PUBLIC_QUERY, month: '2027-02' })],
    ['a month that is not one', () => ({ ...PUBLIC_QUERY, month: '2026-13' })],
    ['a board that is not one', () => ({ ...PUBLIC_QUERY, boardType: 'plywood' })],
    ['a user id that is not one', () => ({ ...PUBLIC_QUERY, userId: 'a b' })],
  ];

  it.each(refusals)(
    'answers %s with the one 404 on the summary and the image, reading nothing',
    async (_name, query) => {
      const summaryAnswer = await call(handleOgProfileRecapSummary, query());
      const imageAnswer = await call(handleOgProfileRecap, query());
      const gateRefusal = await (async () => {
        loadSummary.mockResolvedValueOnce(null);
        return call(handleOgProfileRecapSummary, PUBLIC_QUERY);
      })();

      for (const answer of [summaryAnswer, imageAnswer]) {
        expect(answer.statusCode).toBe(404);
        expect(answer.body).toBe(gateRefusal.body);
        expect(answer.headers).toEqual(gateRefusal.headers);
      }
      expect(loadCard).not.toHaveBeenCalled();
      // Only the gate refusal above reached a loader.
      expect(loadSummary).toHaveBeenCalledTimes(1);
    },
  );

  it('reads a freshly signed link as the owner’s', async () => {
    const answer = await call(handleOgProfileRecapSummary, signedQuery(NOW));
    expect(answer.statusCode).toBe(200);
    expect(loadSummary.mock.calls[0][0]).toMatchObject({ userId: CLIMBER, signedByOwner: true });
  });
});

describe('who a summary read is counted against', () => {
  const limited = () => limiter.mock.calls.map(([identity, operation, max]) => ({ identity, operation, max }));

  it('counts an unsigned read by its address, like the image', async () => {
    await call(handleOgProfileRecapSummary, PUBLIC_QUERY, { 'cf-connecting-ip': '198.51.100.4' });
    expect(limited()).toEqual([
      { identity: '198.51.100.4', operation: 'og-family', max: 120 },
      { identity: '10.0.0.9', operation: 'og-family-peer', max: 600 },
    ]);
  });

  it('counts a read www signed by the visitor www saw, never by www’s address', async () => {
    vi.setSystemTime(VECTOR_ISSUED_AT_MS + 5_000);
    // The month must be open at the vector's clock too.
    const query = { ...PUBLIC_QUERY, month: '2025-11' };
    await call(handleOgProfileRecapSummary, query, {
      'cf-connecting-ip': '198.51.100.4',
      [RECAP_SUMMARY_CALLER_HEADER]: VECTOR_WITH_VISITOR,
    });
    expect(limited()).toEqual([
      { identity: VECTOR_VISITOR_TAG, operation: 'og-recap-summary', max: 120 },
      { identity: 'www', operation: 'og-recap-summary-www', max: 3000 },
    ]);
  });

  it('puts a signed read with no visitor in its own shared bucket', async () => {
    vi.setSystemTime(VECTOR_ISSUED_AT_MS);
    await call(
      handleOgProfileRecapSummary,
      { ...PUBLIC_QUERY, month: '2025-11' },
      {
        [RECAP_SUMMARY_CALLER_HEADER]: VECTOR_WITHOUT_VISITOR,
      },
    );
    expect(limited()).toEqual([{ identity: 'www', operation: 'og-recap-summary-unattributed', max: 600 }]);
  });

  it('answers a visitor over their limit with 429 and reads nothing', async () => {
    vi.setSystemTime(VECTOR_ISSUED_AT_MS);
    limiter.mockRejectedValueOnce(new RateLimitError(17));
    const answer = await call(
      handleOgProfileRecapSummary,
      { ...PUBLIC_QUERY, month: '2025-11' },
      {
        [RECAP_SUMMARY_CALLER_HEADER]: VECTOR_WITH_VISITOR,
      },
    );
    expect(answer.statusCode).toBe(429);
    expect(answer.headers['Retry-After']).toBe('17');
    expect(answer.headers['Cache-Control']).toBe('no-store');
    expect(loadSummary).not.toHaveBeenCalled();
  });

  it('never applies the caller header to the image', async () => {
    vi.setSystemTime(VECTOR_ISSUED_AT_MS);
    await call(
      handleOgProfileRecap,
      { ...PUBLIC_QUERY, month: '2025-11' },
      {
        [RECAP_SUMMARY_CALLER_HEADER]: VECTOR_WITH_VISITOR,
      },
    );
    expect(limited().map(({ operation }) => operation)).toEqual(['og-family', 'og-family-peer']);
  });
});

describe('verifyRecapSummaryCaller', () => {
  it('accepts www’s header inside its two minutes, either side of the clock', () => {
    expect(verifyRecapSummaryCaller(VECTOR_WITH_VISITOR, VECTOR_ISSUED_AT_MS)).toEqual({
      visitorTag: VECTOR_VISITOR_TAG,
    });
    expect(verifyRecapSummaryCaller(VECTOR_WITHOUT_VISITOR, VECTOR_ISSUED_AT_MS + 120_000)).toEqual({
      visitorTag: null,
    });
    expect(verifyRecapSummaryCaller(VECTOR_WITH_VISITOR, VECTOR_ISSUED_AT_MS - 120_000)).not.toBeNull();
  });

  it.each([
    ['stale', VECTOR_WITH_VISITOR, VECTOR_ISSUED_AT_MS + 121_000],
    ['from the future', VECTOR_WITH_VISITOR, VECTOR_ISSUED_AT_MS - 121_000],
    [
      'with another visitor’s tag',
      VECTOR_WITH_VISITOR.replace(VECTOR_VISITOR_TAG, 'A'.repeat(22)),
      VECTOR_ISSUED_AT_MS,
    ],
    ['with the visitor removed', VECTOR_WITH_VISITOR.replace(VECTOR_VISITOR_TAG, '-'), VECTOR_ISSUED_AT_MS],
    ['with a later timestamp', VECTOR_WITH_VISITOR.replace('1767225600', '1767225601'), VECTOR_ISSUED_AT_MS],
    ['malformed', 'v1.now.-.sig', VECTOR_ISSUED_AT_MS],
    ['of another version', VECTOR_WITH_VISITOR.replace('v1.', 'v2.'), VECTOR_ISSUED_AT_MS],
    ['empty', '', VECTOR_ISSUED_AT_MS],
  ])('refuses a header that is %s', (_name, header, now) => {
    expect(verifyRecapSummaryCaller(header, now)).toBeNull();
  });

  it('refuses a repeated header and a missing one', () => {
    expect(verifyRecapSummaryCaller([VECTOR_WITH_VISITOR, VECTOR_WITH_VISITOR], VECTOR_ISSUED_AT_MS)).toBeNull();
    expect(verifyRecapSummaryCaller(undefined, VECTOR_ISSUED_AT_MS)).toBeNull();
  });

  it('refuses everything under another secret or none', () => {
    vi.stubEnv('NEXTAUTH_SECRET', 'another-secret');
    expect(verifyRecapSummaryCaller(VECTOR_WITH_VISITOR, VECTOR_ISSUED_AT_MS)).toBeNull();
    vi.stubEnv('NEXTAUTH_SECRET', '');
    expect(verifyRecapSummaryCaller(VECTOR_WITH_VISITOR, VECTOR_ISSUED_AT_MS)).toBeNull();
  });
});
