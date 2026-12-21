import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { StrictMode } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import ConfirmEmailContent from '../confirm-email-content';

vi.mock('react-i18next', () => ({
  useTranslation: (ns?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(ns, key, options),
    i18n: { language: 'en-US' },
  }),
}));
vi.mock('@/app/lib/backend-url', () => ({ getBackendHttpUrl: () => 'https://api.example.com' }));

afterEach(() => {
  window.history.replaceState({}, '', '/');
  vi.unstubAllGlobals();
});

const token = 'A'.repeat(43);
function openPage(fragment: string) {
  const transport = vi.fn();
  vi.stubGlobal('fetch', transport);
  window.history.replaceState({}, '', '/api/links/auth/confirm-email' + fragment);
  render(
    <StrictMode>
      <ConfirmEmailContent />
    </StrictMode>,
  );
  return transport;
}

describe('Confirming an email', () => {
  it('scrubs the URL and waits for the person to submit even under Strict Mode', async () => {
    const transport = openPage('#token=' + token);
    expect(window.location.hash).toBe('');
    expect(transport).not.toHaveBeenCalled();
    transport.mockResolvedValue(Response.json({ status: 'confirmed' }));
    fireEvent.click(screen.getByRole('button', { name: 'Verify email' }));
    expect(await screen.findByRole('heading', { name: 'Email verified' })).toBeTruthy();
    expect(transport).toHaveBeenCalledExactlyOnceWith(
      'https://api.example.com/auth/account-email',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ action: 'confirm', token }),
        credentials: 'omit',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    expect(screen.queryByRole('button', { name: 'Verify email' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Back to sign in' }).getAttribute('href')).toBe('/auth/login');
  });

  it.each(['', '#token=short', '#token=' + token + '&token=' + token])(
    'rejects missing or ambiguous tokens (%s)',
    (fragment) => {
      const transport = openPage(fragment);
      expect(screen.getByRole('alert').textContent).toMatch(/invalid or has expired/);
      expect(screen.queryByRole('button', { name: 'Verify email' })).toBeNull();
      expect(transport).not.toHaveBeenCalled();
    },
  );

  it('keeps the link for a deliberate retry if unavailable, and retires it when expired', async () => {
    const transport = openPage('#token=' + token);
    transport
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(Response.json({ status: 'expired' }, { status: 400 }));
    fireEvent.click(screen.getByRole('button', { name: 'Verify email' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/try again/i);
    fireEvent.click(screen.getByRole('button', { name: 'Verify email' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/invalid or has expired/);
    expect(screen.queryByRole('button', { name: 'Verify email' })).toBeNull();
    expect(transport).toHaveBeenCalledTimes(2);
  });
});
