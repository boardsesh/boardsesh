import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestAccountEmail } from '../account-email-client';

const origin = 'https://api.example.com/';
const email = 'climber@example.com';
const token = 'a'.repeat(43);

describe('account email transport', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    { action: 'confirm', token },
    { action: 'resend', email, locale: 'es' },
  ] as const)('keeps $action separate from the active session and out of URLs', async (command) => {
    const transport = vi.fn().mockResolvedValue(Response.json({ status: 'sent' }));
    await requestAccountEmail(origin, command, 'unrelated-session', transport);
    expect(transport).toHaveBeenCalledExactlyOnceWith(
      'https://api.example.com/auth/account-email',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(command),
        credentials: 'omit',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  });

  it('passes settings requests through the session guard and projects only public reply fields', async () => {
    const pending = { status: 'pending', email, pendingEmail: 'new@example.com', hasPassword: true };
    const transport = vi.fn().mockResolvedValue(Response.json({ ...pending, token }));
    await expect(requestAccountEmail(origin, { action: 'status' }, 'current', transport)).resolves.toEqual(pending);
    expect(transport).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer current' }) }),
    );
  });

  it.each([{ action: 'verification-status' }, { action: 'verify-current', email, locale: 'fr' }] as const)(
    'keeps $action bound to the current session',
    async (command) => {
      const transport = vi.fn().mockResolvedValue(Response.json({ status: 'confirmed', email }));
      await expect(requestAccountEmail(origin, command, 'current', transport)).resolves.toEqual({
        status: 'confirmed',
        email,
      });
      expect(transport).toHaveBeenCalledExactlyOnceWith(
        'https://api.example.com/auth/account-email',
        expect.objectContaining({
          body: JSON.stringify(command),
          headers: expect.objectContaining({ Authorization: 'Bearer current' }),
          redirect: 'error',
        }),
      );
    },
  );

  it.each([
    [429, undefined, 'rate_limited'],
    [400, { status: 'expired' }, 'expired'],
    [503, { status: 'confirmed' }, 'unavailable'],
    [200, { status: 'unknown' }, 'unavailable'],
    [200, undefined, 'unavailable'],
  ] as const)('handles HTTP %i and %j as %s', async (status, body, expected) => {
    const transport = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
    await expect(requestAccountEmail(origin, { action: 'confirm', token }, undefined, transport)).resolves.toEqual({
      status: expected,
    });
  });

  it('aborts stalled transports after 15 seconds without exposing response details', async () => {
    vi.useFakeTimers();
    const transport: typeof fetch = (_url, options) =>
      new Promise<Response>((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => reject(new Error(email)));
      });
    const reply = requestAccountEmail(origin, { action: 'resend', email }, undefined, transport);
    await vi.advanceTimersByTimeAsync(15_000);
    await expect(reply).resolves.toEqual({ status: 'unavailable' });
    expect(vi.getTimerCount()).toBe(0);
  });
});
