import { describe, expect, it } from 'vite-plus/test';
import { NextRequest } from 'next/server';
import { isProfileRecapSharePath } from '../profile-recap-share-capability';
import { redactShareCapabilitiesFromEvent } from '../observability/redact-share-capabilities';
import { scrubShareCapabilitiesFromEvent, scrubShareCapabilityParams } from '../share-capability';

const { middleware } = await import('@/middleware');

const ORIGIN = 'https://www.boardsesh.com';
const SIG = 'Abcdefghijklmnopqrstuvwxyz0123456789_-ABCDE';
const SIGNED_PATH = `/profile/user_123/recap/2026-11?tz=Europe/Amsterdam&exp=1767225600&sig=${SIG}`;

describe('isProfileRecapSharePath', () => {
  it('matches a shared month and nothing else under a profile', () => {
    expect(isProfileRecapSharePath('/profile/user_123/recap/2026-11')).toBe(true);
    expect(isProfileRecapSharePath('/profile/user_123/recap/2026-11/')).toBe(true);
    expect(isProfileRecapSharePath('/profile/user_123')).toBe(false);
    expect(isProfileRecapSharePath('/profile/user_123/recap')).toBe(false);
    expect(isProfileRecapSharePath('/profile/user_123/statistics')).toBe(false);
    expect(isProfileRecapSharePath('/profile/user_123/recap/2026-11/extra')).toBe(false);
  });
});

describe('middleware headers on a shared month', () => {
  it.each([
    ['a public link', '/profile/user_123/recap/2026-11?tz=UTC'],
    ['a signed link', SIGNED_PATH],
    ['a localized signed link', `/de${SIGNED_PATH}`],
  ])('keeps %s out of every shared cache and sends no referrer', (_case, url) => {
    const response = middleware(new NextRequest(new URL(url, 'http://localhost:3000')));
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('CDN-Cache-Control')).toBe('no-store');
    expect(response.headers.get('Vercel-CDN-Cache-Control')).toBe('no-store');
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
  });

  it('leaves the profile page itself alone', () => {
    const response = middleware(new NextRequest(new URL('/profile/user_123', 'http://localhost:3000')));
    expect(response.headers.get('Referrer-Policy')).toBeNull();
    expect(response.headers.get('CDN-Cache-Control')).toBeNull();
  });
});

describe('the owner’s signature in analytics and error reports', () => {
  it('drops sig from a page URL PostHog would record, and keeps the rest', () => {
    expect(scrubShareCapabilityParams(`${ORIGIN}${SIGNED_PATH}`)).toBe(
      `${ORIGIN}/profile/user_123/recap/2026-11?tz=Europe/Amsterdam&exp=1767225600`,
    );
  });

  it('leaves no signature in a PostHog pageview', () => {
    const event = {
      event: '$pageview',
      properties: {
        $current_url: `${ORIGIN}${SIGNED_PATH}`,
        $set_once: { $initial_current_url: `${ORIGIN}${SIGNED_PATH}` },
      },
    };
    expect(JSON.stringify(scrubShareCapabilitiesFromEvent(event))).not.toContain(SIG);
  });

  it('redacts the signature from a Sentry event, the backend image URL included', () => {
    const event = {
      request: { url: `${ORIGIN}${SIGNED_PATH}`, query_string: SIGNED_PATH.split('?')[1] },
      breadcrumbs: [{ data: { url: `https://ws.boardsesh.com/og/profile-recap?userId=user_123&sig=${SIG}` } }],
    };
    const redacted = redactShareCapabilitiesFromEvent(event);
    expect(JSON.stringify(redacted)).not.toContain(SIG);
    expect(redacted.request.url).toContain('sig=[redacted]');
  });

  it('still redacts an event that cannot be serialized, instead of sending it as it was', () => {
    class Scope {
      self: Scope = this;
    }
    const event = {
      request: { url: `${ORIGIN}${SIGNED_PATH}` },
      sdkProcessingMetadata: { scope: new Scope() },
      cyclic: {} as Record<string, unknown>,
    };
    event.cyclic.back = event;
    const redacted = redactShareCapabilitiesFromEvent(event);
    expect(redacted.request.url).toBe(
      `${ORIGIN}/profile/user_123/recap/2026-11?tz=Europe/Amsterdam&exp=1767225600&sig=[redacted]`,
    );
    expect(redacted.sdkProcessingMetadata.scope).toBeInstanceOf(Scope);
  });
});
