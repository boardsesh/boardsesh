import { describe, expect, it, vi } from 'vite-plus/test';

vi.mock('../../auth-interceptor', () => ({ authenticatedFetch: vi.fn() }));
vi.mock('../../env', () => ({ BACKEND_URL: 'https://api.example.test/' }));
vi.mock('../../native-app-identity', () => ({
  nativeAppVariant: 'production',
  nativeIdentity: { scheme: 'com.boardsesh.app' },
}));
vi.mock('expo-web-browser', () => ({ openAuthSessionAsync: vi.fn() }));

const { BoardAccountError } = await import('../../aurora-credentials');
const { MoonBoardImportError } = await import('../../moonboard-import/moonboard-import-api');
const { canSubmitSignIn, formatCountdown, offersFileInstead, secondsUntil, signInErrorFor } =
  await import('../logbook-import-errors');

const NOW = 1_000_000;

describe('signInErrorFor', () => {
  it('hints at a username when an Aurora board got an email', () => {
    const error = new BoardAccountError('invalid_credentials');
    expect(signInErrorFor(error, { brand: 'tension', identifier: 'me@example.com', now: NOW })).toEqual({
      kind: 'wrong-login',
      hint: 'username-not-email',
    });
    expect(signInErrorFor(error, { brand: 'tension', identifier: 'climber', now: NOW })).toEqual({
      kind: 'wrong-login',
      hint: null,
    });
    // Kilter's app signs in with an email, so no hint.
    expect(signInErrorFor(error, { brand: 'kilter', identifier: 'me@example.com', now: NOW })).toEqual({
      kind: 'wrong-login',
      hint: null,
    });
  });

  it('counts down 60 s when Aurora rate limits', () => {
    expect(
      signInErrorFor(new BoardAccountError('rate_limited'), { brand: 'kilter', identifier: 'a', now: NOW }),
    ).toEqual({ kind: 'rate-limited', retryAt: NOW + 60_000 });
  });

  it('only reads not_allowed as a closed Kilter sign-in for Kilter', () => {
    const error = new BoardAccountError('not_allowed');
    expect(signInErrorFor(error, { brand: 'kilter', identifier: 'a', now: NOW })).toEqual({
      kind: 'kilter-not-allowed',
    });
    expect(signInErrorFor(error, { brand: 'tension', identifier: 'a', now: NOW })).toEqual({ kind: 'failed' });
  });

  it('maps the remaining Aurora codes', () => {
    const context = { brand: 'tension' as const, identifier: 'a', now: NOW };
    expect(signInErrorFor(new BoardAccountError('account_already_linked'), context)).toEqual({
      kind: 'already-linked',
    });
    expect(signInErrorFor(new BoardAccountError('unauthorized'), context)).toEqual({ kind: 'signed-out' });
    expect(signInErrorFor(new BoardAccountError('request_failed'), context)).toEqual({ kind: 'failed' });
  });

  it('reads a fetch that got no answer as no signal', () => {
    const context = { brand: 'tension' as const, identifier: 'a', now: NOW };
    expect(signInErrorFor(new TypeError('Network request failed'), context)).toEqual({ kind: 'network' });
    expect(signInErrorFor(new Error('boom'), context)).toEqual({ kind: 'failed' });
  });

  it('maps MoonBoard failures, waits included', () => {
    const context = { brand: 'moonboard' as const, identifier: 'a', now: NOW };
    expect(signInErrorFor(new MoonBoardImportError({ kind: 'rate-limited', retryAfterSeconds: 30 }), context)).toEqual({
      kind: 'rate-limited',
      retryAt: NOW + 30_000,
    });
    expect(
      signInErrorFor(new MoonBoardImportError({ kind: 'moonboard-unavailable', retryAfterSeconds: 120 }), context),
    ).toEqual({ kind: 'unreachable', retryAt: NOW + 120_000 });
    expect(signInErrorFor(new MoonBoardImportError({ kind: 'not-open' }), context)).toEqual({ kind: 'not-open' });
    expect(signInErrorFor(new MoonBoardImportError({ kind: 'wrong-login' }), context)).toEqual({
      kind: 'wrong-login',
      hint: null,
    });
    expect(signInErrorFor(new MoonBoardImportError({ kind: 'network' }), context)).toEqual({ kind: 'network' });
  });

  it('never trusts an unknown error', () => {
    expect(signInErrorFor(new Error('boom'), { brand: 'kilter', identifier: 'a', now: NOW })).toEqual({
      kind: 'failed',
    });
  });
});

describe('countdown', () => {
  it('rounds up and stops at zero', () => {
    expect(secondsUntil(NOW + 1_500, NOW)).toBe(2);
    expect(secondsUntil(NOW - 5_000, NOW)).toBe(0);
  });

  it('formats minutes and hours', () => {
    expect(formatCountdown(42)).toBe('0:42');
    expect(formatCountdown(725)).toBe('12:05');
    expect(formatCountdown(3723)).toBe('1:02:03');
  });
});

describe('offersFileInstead', () => {
  it('offers a file to Aurora boards, to Kilter only when its sign-in is closed, never to MoonBoard', () => {
    expect(offersFileInstead('tension', null)).toBe(true);
    expect(offersFileInstead('kilter', null)).toBe(false);
    expect(offersFileInstead('kilter', { kind: 'kilter-not-allowed' })).toBe(true);
    expect(offersFileInstead('moonboard', { kind: 'not-open' })).toBe(false);
  });
});

describe('canSubmitSignIn', () => {
  const filled = { identifier: 'climber', password: 'secret', busy: false, error: null, now: NOW };

  it('needs both fields and no request in flight', () => {
    expect(canSubmitSignIn(filled)).toBe(true);
    expect(canSubmitSignIn({ ...filled, identifier: '  ' })).toBe(false);
    expect(canSubmitSignIn({ ...filled, password: '' })).toBe(false);
    expect(canSubmitSignIn({ ...filled, busy: true })).toBe(false);
  });

  it('waits out a countdown and stays shut while MoonBoard copying is off', () => {
    expect(canSubmitSignIn({ ...filled, error: { kind: 'rate-limited', retryAt: NOW + 1 } })).toBe(false);
    expect(canSubmitSignIn({ ...filled, error: { kind: 'rate-limited', retryAt: NOW } })).toBe(true);
    expect(canSubmitSignIn({ ...filled, error: { kind: 'not-open' } })).toBe(false);
    expect(canSubmitSignIn({ ...filled, error: { kind: 'wrong-login', hint: null } })).toBe(true);
  });
});
