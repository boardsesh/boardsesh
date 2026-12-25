import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vite-plus/test';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import AdminAffiliatesPage, { generateMetadata } from '@/app/(site)/admin/affiliates/page';

const check = vi.fn();
vi.mock('@/app/lib/admin/check-admin', () => ({ checkAdmin: () => check() }));
vi.mock('@/app/lib/i18n/server', () => ({
  getServerTranslation: async (namespace: string) => ({
    locale: 'en-US',
    t: (key: string) => tFromCatalog(namespace, key),
  }),
}));
vi.mock('@/app/components/admin/affiliates/affiliate-dashboard', () => ({
  default: ({ adminId }: { adminId: string }) => <div>{adminId}</div>,
}));
vi.mock('@/app/components/i18n/locale-link', () => ({ default: 'a' }));

describe('admin referral route', () => {
  it.each([
    { authenticated: false },
    { authenticated: true, userId: 'regular', isAdmin: false, boardScopedOnly: false, hasGlobalAdmin: false },
    { authenticated: true, userId: 'scoped', isAdmin: true, boardScopedOnly: true, hasGlobalAdmin: false },
  ])('withholds the dashboard from a viewer without global admin rights ($userId)', async (access) => {
    check.mockResolvedValueOnce(access);
    render(await AdminAffiliatesPage());
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.queryByRole('heading')).toBeNull();
  });
  it('binds the protected dashboard to the admitted account', async () => {
    check.mockResolvedValueOnce({ authenticated: true, userId: 'global-admin', isAdmin: true, hasGlobalAdmin: true });
    render(await AdminAffiliatesPage());
    expect(screen.getByRole('heading', { level: 1, name: 'Creator deals' })).toBeTruthy();
    expect(screen.getByText('global-admin')).toBeTruthy();
  });
  it('keeps this private utility out of search', async () => {
    const metadata = await generateMetadata();
    expect(metadata.robots).toMatchObject({ index: false, follow: true });
    expect(metadata.alternates?.canonical).toBe('/admin/affiliates');
  });
});
