import { describe, expect, it } from 'vite-plus/test';
import { classifyConsoleError } from '../console-errors';

function graphQLError(extensions: Record<string, unknown>, message = 'Server text') {
  return { response: { errors: [{ message, extensions }] } };
}

describe('classifyConsoleError', () => {
  it.each([
    [{ code: 'NOT_FOUND' }, 'not-available'],
    [{ code: 'NOT_FOUND', reason: 'NOT_FOUND' }, 'gone'],
    [{ code: 'SERVICE_UNAVAILABLE', retryAfterSeconds: 60 }, 'paused'],
    [{ code: 'SERVICE_UNAVAILABLE', reason: 'BUSY' }, 'busy'],
    [{ code: 'SERVICE_UNAVAILABLE', reason: 'ALLOWLIST_UNAVAILABLE', retryAfterSeconds: 60 }, 'invite-check-failed'],
    [{ code: 'FORBIDDEN', reason: 'NOT_ALLOWLISTED' }, 'not-allowlisted'],
    [{ code: 'FORBIDDEN', reason: 'EMAIL_NOT_VERIFIED' }, 'email-not-verified'],
    [{ code: 'FORBIDDEN', reason: 'SUSPENDED' }, 'suspended'],
    [{ code: 'FORBIDDEN', reason: 'RECENT_SIGN_IN_REQUIRED', maxAgeSeconds: 300 }, 'sign-in-again'],
    [{ code: 'SERVICE_UNAVAILABLE', reason: 'REGISTRATION_PAUSED' }, 'registration-paused'],
    [{ code: 'FORBIDDEN', reason: 'DEVELOPER_BANNED' }, 'banned'],
    [{ code: 'BAD_USER_INPUT', reason: 'REGISTRATION_LIMIT_REACHED' }, 'registration-limit'],
    [{ code: 'BAD_USER_INPUT', reason: 'NAME_RESERVED', field: 'name' }, 'name-reserved'],
    [{ code: 'SERVICE_UNAVAILABLE', reason: 'EMAIL_PROOF_PAUSED' }, 'email-proof-paused'],
    [{ code: 'SERVICE_UNAVAILABLE', reason: 'EMAIL_PROOF_UNAVAILABLE' }, 'email-proof-unavailable'],
    [{ code: 'BAD_USER_INPUT', reason: 'EMAIL_INBOX_LIMIT' }, 'email-inbox-limit'],
    [{ code: 'FORBIDDEN', reason: 'APP_NOT_MANAGED' }, 'app-not-managed'],
    [{ code: 'RATE_LIMITED', retryAfterSeconds: 12 }, 'rate-limited'],
    [{ code: 'INTERNAL_SERVER_ERROR' }, 'failed'],
  ])('reads %j as %s, by code and reason', (extensions, kind) => {
    expect(classifyConsoleError(graphQLError(extensions)).kind).toBe(kind);
  });

  it("shows the server's own refusal for a bad field, which names the rule", () => {
    expect(
      classifyConsoleError(
        graphQLError({ code: 'BAD_USER_INPUT', reason: 'INVALID_INPUT' }, 'A redirect URI cannot have a fragment (#).'),
      ),
    ).toEqual({ kind: 'invalid-input', message: 'A redirect URI cannot have a fragment (#).' });
  });

  it('says which name is too close to a protected one, and never takes the server text', () => {
    expect(
      classifyConsoleError(
        graphQLError({ code: 'BAD_USER_INPUT', reason: 'NAME_RESERVED', field: 'publisherName' }, 'English text'),
      ),
    ).toEqual({ kind: 'name-reserved', field: 'publisherName' });
  });

  it('calls a network failure or anything without a GraphQL error a plain failure', () => {
    expect(classifyConsoleError(new TypeError('Failed to fetch')).kind).toBe('failed');
    expect(classifyConsoleError({ response: { errors: [] } }).kind).toBe('failed');
    expect(classifyConsoleError(null).kind).toBe('failed');
  });
});
