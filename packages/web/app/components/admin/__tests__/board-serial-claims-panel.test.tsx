import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import BoardSerialClaimsPanel from '../board-serial-claims-panel';

const { request, readPhoto, actor } = vi.hoisted(() => ({
  request: vi.fn(),
  readPhoto: vi.fn(),
  actor: { id: 'admin' },
}));
vi.mock('@/app/lib/graphql/client', () => ({ createGraphQLHttpClient: () => ({ request }) }));
vi.mock('@/app/lib/auth/session-guard', () => ({ guardedFetch: readPhoto }));
vi.mock('@/app/hooks/use-ws-auth-token', () => ({ useWsAuthToken: () => ({ token: 'admin-token' }) }));
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: actor } }) }));
vi.mock('@/app/components/i18n/locale-link', () => ({ default: 'a' }));
vi.mock('@/app/lib/backend-url', () => ({ getBackendHttpUrl: () => 'https://test.example' }));
vi.mock('@/app/lib/client-identity', () => ({ webClientIdentityHeaders: () => ({}) }));
vi.mock('react-i18next', () => ({
  useTranslation: (ns: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(ns, key, options),
    i18n: { language: 'en-US' },
  }),
}));

const claim = {
  uuid: 'claim-uuid',
  serialNumber: 'TEST-234',
  gymName: 'Test gym',
  gymUuid: 'gym-id',
  boardName: 'Test board',
  boardSlug: 'test-board',
  boardUuid: 'board-id',
  claimantName: 'Staff',
  createdAt: '2026-01-02T03:00:00Z',
  hasPhoto: true,
  currentTarget: true,
};

beforeEach(() => {
  actor.id = 'admin';
  vi.resetAllMocks();
  request.mockResolvedValue({ adminBoardSerialClaims: [claim] });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Private controller claim review', () => {
  it('requests evidence only on demand, releases it and clears the queue on account change', async () => {
    const revoke = vi.fn();
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = () => 'blob:claim-test';
        static revokeObjectURL = revoke;
      },
    );
    readPhoto.mockResolvedValue({
      ok: true,
      headers: new Headers({ 'Content-Type': 'image/jpeg' }),
      blob: async () => new Blob(),
    });
    const { rerender } = render(<BoardSerialClaimsPanel />);
    expect(await screen.findByText(/TEST-234/)).toBeTruthy();
    expect(screen.getByText('board-id')).toBeTruthy();
    expect(readPhoto).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'View evidence' }));
    expect((await screen.findByRole('img')).getAttribute('src')).toBe('blob:claim-test');
    expect(readPhoto).toHaveBeenCalledWith(
      'https://test.example/api/board-serial-claims?claimUuid=claim-uuid',
      expect.objectContaining({
        headers: { Authorization: 'Bearer admin-token' },
        cache: 'no-store',
      }),
    );
    request.mockRejectedValueOnce(new Error('access denied'));
    actor.id = 'other';
    rerender(<BoardSerialClaimsPanel />);
    expect(screen.queryByText(/TEST-234/)).toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
    expect(revoke).toHaveBeenCalledWith('blob:claim-test');
    expect((await screen.findByRole('alert')).textContent).toContain("Couldn't load reports");
  });

  it('warns on stale targets and explicitly confirms closing without sending serials back', async () => {
    request
      .mockResolvedValueOnce({ adminBoardSerialClaims: [{ ...claim, currentTarget: false, hasPhoto: false }] })
      .mockResolvedValueOnce({ closeBoardSerialClaim: true })
      .mockResolvedValueOnce({ adminBoardSerialClaims: [] });
    render(<BoardSerialClaimsPanel />);
    expect((await screen.findByRole('alert')).textContent).toContain('access has changed');
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('button', { name: 'View evidence' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close claim' }));
    expect(request).toHaveBeenCalledTimes(1);
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('removes the submitted serial and photo');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close claim' }));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    expect(request.mock.calls[1][1]).toEqual({ claimUuid: 'claim-uuid' });
    expect(await screen.findByText('Nothing here.')).toBeTruthy();
    expect(screen.queryByText(/TEST-234/)).toBeNull();
  });
});
