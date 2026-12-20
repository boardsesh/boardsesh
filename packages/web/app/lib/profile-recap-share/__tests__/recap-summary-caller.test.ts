// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

vi.mock('server-only', () => ({}));

import {
  CLOUDFLARE_ORIGIN_PROOF_HEADER,
  CLOUDFLARE_ORIGIN_PROOF_SECRET_ENV,
} from '@/app/lib/auth/trusted-client-ip.server';
import { isRecapShareRateLimited, RecapShareSummaryUnavailableError } from '../recap-share-errors';
import { RECAP_SUMMARY_CALLER_HEADER, recapSummaryCallerHeaders } from '../recap-summary-caller.server';

// The backend's own vector (`og-profile-recap-summary-limits.test.ts` verifies
// these exact strings): secret `recap-caller-test-secret`, issued at 1767225600,
// for the visitor limit key `203.0.113.7`, and for a read with no visitor.
const VECTOR_SECRET = 'recap-caller-test-secret';
const VECTOR_ISSUED_AT_MS = 1767225600_000;
const VECTOR_WITH_VISITOR = 'v1.1767225600.vuVEocS-0Q_PguLXQFa9Yf.8IreAvWM60fCht1ZosPBDl_UCia5qYlE69B96RAi7oI';
const VECTOR_WITHOUT_VISITOR = 'v1.1767225600.-.Jaa4ICr9CqRaaCMSzLXLBjz_wHiDrE7WixlyiwKNFlg';

const CLOUDFLARE_EDGE = '172.70.1.2';
const VISITOR = '203.0.113.7';
const PROOF_SECRET = 'origin-proof-fixture-secret-at-least-32-bytes';

const header = (requestHeaders: Record<string, string>, now = VECTOR_ISSUED_AT_MS) =>
  recapSummaryCallerHeaders(new Headers(requestHeaders), now)[RECAP_SUMMARY_CALLER_HEADER];

const throughCloudflare = (visitor: string) => ({
  'x-forwarded-for': `${visitor}, ${CLOUDFLARE_EDGE}`,
  'cf-connecting-ip': visitor,
});

const tagOf = (value: string) => value.split('.')[2];

beforeEach(() => {
  vi.stubEnv('NEXTAUTH_SECRET', VECTOR_SECRET);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('recapSummaryCallerHeaders', () => {
  it('signs the visitor Cloudflare reported, as the backend verifies it', () => {
    expect(header(throughCloudflare(VISITOR))).toBe(VECTOR_WITH_VISITOR);
  });

  it('carries no address, only a tag', () => {
    expect(header(throughCloudflare(VISITOR))).not.toContain(VISITOR);
  });

  it('gives two visitors two tags and one visitor one tag', () => {
    expect(tagOf(header(throughCloudflare('203.0.113.7')))).toBe(tagOf(header(throughCloudflare('203.0.113.7'))));
    expect(tagOf(header(throughCloudflare('203.0.113.7')))).not.toBe(tagOf(header(throughCloudflare('203.0.113.8'))));
    // One /64 is one visitor.
    expect(tagOf(header(throughCloudflare('2001:db8:1:2::1')))).toBe(
      tagOf(header(throughCloudflare('2001:db8:1:2:ffff::9'))),
    );
  });

  it('signs a read with no visitor when no Cloudflare hop names one', () => {
    expect(header({})).toBe(VECTOR_WITHOUT_VISITOR);
    // A caller straight at the origin cannot choose a visitor with its own header.
    expect(header({ 'x-forwarded-for': '198.51.100.7', 'cf-connecting-ip': VISITOR })).toBe(VECTOR_WITHOUT_VISITOR);
  });

  it('never believes a visitor from a request without our zone’s proof, once the proof is configured', () => {
    vi.stubEnv(CLOUDFLARE_ORIGIN_PROOF_SECRET_ENV, PROOF_SECRET);
    const proven = header({ ...throughCloudflare(VISITOR), [CLOUDFLARE_ORIGIN_PROOF_HEADER]: PROOF_SECRET });
    const unproven = header(throughCloudflare(VISITOR));
    expect(proven).toBe(VECTOR_WITH_VISITOR);
    // Counted on the hop our ingress saw, not on the visitor it claimed.
    expect(tagOf(unproven)).not.toBe(tagOf(proven));
    expect(tagOf(unproven)).not.toBe('-');
  });

  it('sends nothing without NEXTAUTH_SECRET', () => {
    vi.stubEnv('NEXTAUTH_SECRET', '');
    expect(recapSummaryCallerHeaders(new Headers(), VECTOR_ISSUED_AT_MS)).toEqual({});
  });
});

describe('isRecapShareRateLimited', () => {
  it('is true for the backend’s 429 and nothing else', () => {
    expect(isRecapShareRateLimited(new RecapShareSummaryUnavailableError(429))).toBe(true);
    expect(isRecapShareRateLimited(new RecapShareSummaryUnavailableError(503))).toBe(false);
    expect(isRecapShareRateLimited(new RecapShareSummaryUnavailableError(null))).toBe(false);
    expect(isRecapShareRateLimited(new Error('Recap share summary unavailable (429)'))).toBe(false);
  });
});
