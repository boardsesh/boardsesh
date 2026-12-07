import { describe, expect, it, vi } from 'vite-plus/test';
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import type { OAuthClient } from '@boardsesh/shared-schema';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';

const DRAFT_VERSION = '2026-12-01-draft';

vi.mock('react-i18next', () => ({
  useTranslation: (ns?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(ns, key, options),
    i18n: { language: 'en-US' },
  }),
}));
// The console as it would ship while the owner has not approved new terms yet.
vi.mock('@boardsesh/auth-protocol/partner-oauth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@boardsesh/auth-protocol/partner-oauth')>()),
  PARTNER_DEVELOPER_TERMS_VERSION: DRAFT_VERSION,
}));
vi.mock('../webhook-dialog', () => ({ default: () => null }));

const { default: AppCard } = await import('../app-card');

function app(overrides: Partial<OAuthClient> = {}): OAuthClient {
  return {
    clientId: 'bsk_planner',
    name: 'Hangboard Planner',
    publisherName: 'Planner Labs',
    homepageUrl: 'https://planner.example/',
    privacyPolicyUrl: 'https://planner.example/privacy',
    applicationType: 'WEB',
    tokenEndpointAuthMethod: 'CLIENT_SECRET_BASIC',
    redirectUris: ['https://planner.example/oauth/boardsesh'],
    createdAt: '2026-11-10T09:00:00.000Z',
    suspendedAt: null,
    suspensionReason: null,
    maxActiveConnections: 25,
    maxNewConnectionsPerDay: 20,
    activeConnections: 3,
    // The backend answers this way while its current terms are a draft.
    acceptedTermsVersion: '2026-11-17',
    acceptedTermsCurrent: false,
    canAcceptTerms: false,
    ...overrides,
  };
}

describe('AppCard while the current developer terms are a draft', () => {
  it('asks no app to accept them, and still shows the version each app accepted', () => {
    const onAcceptTerms = vi.fn();
    render(
      <ul>
        <AppCard
          app={app()}
          locale="en-US"
          onEdit={vi.fn()}
          onRotate={vi.fn()}
          onDelete={vi.fn()}
          onAcceptTerms={onAcceptTerms}
          acceptingTerms={false}
          onCopyFailed={vi.fn()}
        />
      </ul>,
    );
    const card = within(screen.getByRole('listitem', { name: 'Hangboard Planner' }));
    expect(card.getByText('Version 2026-11-17')).toBeTruthy();
    expect(card.queryByText('New developer terms')).toBeNull();
    expect(card.queryByRole('button', { name: 'Accept current terms' })).toBeNull();
    expect(card.queryByRole('link', { name: 'Read the terms (opens in a new tab)' })).toBeNull();
    expect(onAcceptTerms).not.toHaveBeenCalled();
  });
});
