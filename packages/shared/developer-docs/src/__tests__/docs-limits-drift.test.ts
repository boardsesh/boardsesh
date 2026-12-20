import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import * as page from '../samples';

// The page states numbers the backend owns, and none of them lives in a package
// the web may import. Reading the backend source here (never importing it into
// the bundle) makes a changed constant fail this test instead of going stale.
const BACKEND = join(import.meta.dirname, '..', '..', '..', '..', 'backend', 'src');

function source(relativePath: string): string {
  return readFileSync(join(BACKEND, relativePath), 'utf8');
}

function constant(text: string, name: string): number {
  const match = new RegExp(`\\b${name}\\s*[=:]\\s*(\\d+)\\s*[;,]`).exec(text);
  if (!match) {
    throw new Error(`${name} not found in the backend source`);
  }
  return Number(match[1]);
}

describe('developer docs numbers match the backend', () => {
  const rules = source('auth/partner/registration-rules.ts');
  const authority = source('auth/partner/authority.ts');
  const configuration = source('auth/partner/configuration.ts');
  const router = source('handlers/public-api/router.ts');
  const partnerAuth = source('handlers/partner-auth.ts');

  it('registration caps', () => {
    expect(page.APPS_PER_DEVELOPER).toBe(constant(rules, 'PARTNER_APPS_PER_DEVELOPER'));
    expect(page.APP_REGISTRATIONS_PER_WINDOW).toBe(constant(rules, 'PARTNER_APP_REGISTRATIONS_PER_WINDOW'));
    expect(page.APP_REGISTRATION_WINDOW_DAYS).toBe(constant(rules, 'PARTNER_APP_REGISTRATION_WINDOW_DAYS'));
    expect(page.REDIRECT_URIS_PER_APP).toBe(constant(rules, 'PARTNER_REDIRECT_URIS_PER_APP'));
    expect(page.EARLY_ACCESS_LIVE_CLIMBERS).toBe(constant(rules, 'PARTNER_LAUNCH_MAX_ACTIVE_CONNECTIONS'));
    expect(page.EARLY_ACCESS_NEW_PER_DAY).toBe(constant(rules, 'PARTNER_LAUNCH_MAX_NEW_CONNECTIONS_PER_DAY'));
  });

  it('token lifetimes', () => {
    expect(page.ACCESS_TOKEN_SECONDS).toBe(constant(authority, 'accessTokenExpiresIn'));
    const refresh = /refreshTokenExpiresIn:\s*(\d+) \* 24 \* 60 \* 60/.exec(authority);
    expect(page.REFRESH_TOKEN_DAYS).toBe(Number(refresh?.[1]));
    expect(page.CODE_SECONDS).toBe(constant(configuration, 'PARTNER_AUTHORIZATION_CODE_LIFETIME_SECONDS'));
  });

  it('support address in the moderation emails', () => {
    const emails = source('email/partner-app-emails.ts');
    expect(/PARTNER_SUPPORT_EMAIL\s*=\s*'([^']+)'/.exec(emails)?.[1]).toBe(page.SUPPORT_EMAIL);
  });

  it('support address', () => {
    // The backend's refusals name the address from auth-protocol; the page names this one.
    const protocol = readFileSync(
      join(import.meta.dirname, '..', '..', '..', 'auth-protocol', 'src', 'partner-oauth.ts'),
      'utf8',
    );
    expect(/PARTNER_SUPPORT_EMAIL = '([^']+)'/.exec(protocol)?.[1]).toBe(page.SUPPORT_EMAIL);
  });

  it('request limits', () => {
    expect(page.API_PER_CLIMBER).toBe(constant(router, 'API_PER_CONNECTION'));
    expect(page.API_PER_APP).toBe(constant(router, 'API_PER_APP'));
    expect(page.TOKEN_EXCHANGE_PER_APP_AND_IP).toBe(constant(partnerAuth, 'TOKEN_PER_APP_AND_IP'));
    expect(page.REFRESH_PER_CLIMBER).toBe(constant(partnerAuth, 'REFRESH_PER_CONNECTION'));
  });

  it('webhook delivery numbers', () => {
    const policy = source('services/partner-webhooks/policy.ts');
    const transport = source('services/partner-webhooks/transport.ts');
    const settings = source('services/partner-webhooks/settings.ts');
    const workouts = source('services/public-api/workouts.ts');
    expect(page.WEBHOOK_DEADLINE_SECONDS * 1000).toBe(
      Number(/WEBHOOK_DEADLINE_MS = ([\d_]+);/.exec(transport)?.[1].replaceAll('_', '')),
    );
    expect(page.WEBHOOK_SLOW_SECONDS * 1000).toBe(
      Number(/WEBHOOK_SLOW_MS = ([\d_]+);/.exec(policy)?.[1].replaceAll('_', '')),
    );
    expect(page.WEBHOOK_MAX_ATTEMPTS).toBe(constant(policy, 'WEBHOOK_MAX_ATTEMPTS'));
    expect(policy).toContain(`WEBHOOK_MAX_AGE_MS = ${page.WEBHOOK_EVENT_MAX_AGE_HOURS} * 60 * 60 * 1000`);
    expect(policy).toContain(`DISABLE_FAILURE_SPAN_MS = ${page.WEBHOOK_SWITCH_OFF_HOURS} * 60 * 60 * 1000`);
    expect(page.WEBHOOK_OPEN_DELIVERIES_PER_APP).toBe(constant(policy, 'OPEN_DELIVERIES_PER_APP'));
    expect(page.WEBHOOK_TESTS_PER_APP_PER_HOUR).toBe(constant(policy, 'TEST_DELIVERIES_PER_APP_PER_HOUR'));
    expect(page.WEBHOOK_TESTS_PER_DEVELOPER_PER_HOUR).toBe(constant(policy, 'TEST_DELIVERIES_PER_DEVELOPER_PER_HOUR'));
    expect(settings).toContain(`Date.now() + ${page.WEBHOOK_SECRET_OVERLAP_HOURS} * 60 * 60 * 1000`);
    expect(workouts).toContain(`(unfinished?.total ?? 0) >= ${page.WORKOUTS_UNFINISHED_PER_CLIMBER}`);
  });

  it('climb image limits', () => {
    const images = source('handlers/public-api/images.ts');
    expect(page.IMAGE_FETCHES_PER_IP).toBe(constant(images, 'CLIMB_IMAGE_REQUESTS_PER_ADDRESS'));
    expect(page.IMAGE_RENDERS_PER_APP).toBe(constant(images, 'CLIMB_IMAGE_RENDERS_PER_APP'));
  });
});
