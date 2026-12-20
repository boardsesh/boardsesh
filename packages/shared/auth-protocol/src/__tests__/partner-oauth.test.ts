import { describe, expect, it } from 'vitest';
import {
  developerTermsVersionCovers,
  isDraftDeveloperTermsVersion,
  PARTNER_CONSENT_ERRORS,
  PARTNER_CONSOLE_ALLOWLIST_UNAVAILABLE,
  PARTNER_CONSOLE_DEVELOPER_BANNED,
  PARTNER_CONSOLE_RECENT_SIGN_IN_REQUIRED,
  PARTNER_CONSOLE_REGISTRATION_LIMIT_REACHED,
  PARTNER_CONSOLE_REGISTRATION_PAUSED,
  PARTNER_DEVELOPER_TERMS_VERSION,
  PARTNER_OAUTH_ISSUER,
} from '../partner-oauth';

describe('partner OAuth constants', () => {
  it('names the issuer the backend serves and the www pages return to', () => {
    expect(PARTNER_OAUTH_ISSUER).toBe('https://api.boardsesh.com/api/auth');
  });

  it('gives each consent refusal its own code', () => {
    const codes = Object.values(PARTNER_CONSENT_ERRORS);
    expect(new Set(codes).size).toBe(codes.length);
    expect(PARTNER_CONSENT_ERRORS).toMatchObject({ linkSpent: 'link_spent', appSuspended: 'app_suspended' });
  });

  it('gives each console refusal its own reason', () => {
    const reasons = [
      PARTNER_CONSOLE_ALLOWLIST_UNAVAILABLE,
      PARTNER_CONSOLE_RECENT_SIGN_IN_REQUIRED,
      PARTNER_CONSOLE_REGISTRATION_PAUSED,
      PARTNER_CONSOLE_DEVELOPER_BANNED,
      PARTNER_CONSOLE_REGISTRATION_LIMIT_REACHED,
    ];
    expect(new Set(reasons).size).toBe(reasons.length);
  });
});

describe('developer terms versions', () => {
  it('ships a published version that sorts as an ISO date', () => {
    expect(isDraftDeveloperTermsVersion(PARTNER_DEVELOPER_TERMS_VERSION)).toBe(false);
    expect(PARTNER_DEVELOPER_TERMS_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(isDraftDeveloperTermsVersion('2026-12-01-draft')).toBe(true);
  });

  it('counts the current version or a later one as current, never an older one or none', () => {
    expect(developerTermsVersionCovers('2026-11-17', '2026-11-17')).toBe(true);
    expect(developerTermsVersionCovers('2026-12-01', '2026-11-17')).toBe(true);
    expect(developerTermsVersionCovers('2026-11-16', '2026-11-17')).toBe(false);
    expect(developerTermsVersionCovers(null, '2026-11-17')).toBe(false);
    // A published version sorts before the same day's draft.
    expect(developerTermsVersionCovers('2026-11-17', '2026-11-17-draft')).toBe(false);
  });
});
