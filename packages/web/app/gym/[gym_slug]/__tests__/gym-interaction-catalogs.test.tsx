import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vite-plus/test';
import { useTranslation } from 'react-i18next';
import { I18nProvider } from '@/app/lib/i18n/client';
import { GymViewerProvider } from '../gym-viewer-context';
import GymInteractionProviders from '../gym-interaction-providers';

vi.mock('@/app/components/marketing/marketing-session-store', () => ({
  useMarketingSession: () => ({ session: { data: null, status: 'unauthenticated' } }),
}));
vi.mock('@/app/components/marketing/marketing-query-provider', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('@/app/components/providers/snackbar-provider', () => ({
  SnackbarProvider: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('@/app/components/providers/auth-modal-provider', () => ({
  AuthModalProvider: ({ children }: { children: React.ReactNode }) => children,
}));
afterEach(cleanup);

it('loads the real auth catalog in the document language before an interaction mounts', async () => {
  function AuthProbe() {
    const { t } = useTranslation('auth');
    return <button>{t('login.submit.signIn')}</button>;
  }
  render(
    <I18nProvider locale="fr" resources={{ common: { actions: { loading: 'Chargement', retry: 'Réessayer' } } }}>
      <GymViewerProvider expectedViewerKey="anonymous">
        <GymInteractionProviders>
          <AuthProbe />
        </GymInteractionProviders>
      </GymViewerProvider>
    </I18nProvider>,
  );
  expect(await screen.findByRole('button', { name: 'Se connecter' })).toBeTruthy();
  expect(screen.queryByText('login.submit.signIn')).toBeNull();
});
