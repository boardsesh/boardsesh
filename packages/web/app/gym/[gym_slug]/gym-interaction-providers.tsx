'use client';

import { reloadGymViewerDocument } from './gym-viewer-navigation';

import React, { useEffect, useState } from 'react';
import Button from '@mui/material/Button';
import { loadCatalog } from '@boardsesh/i18n/catalog-loader';
import { useDocumentLocale } from '@/app/lib/i18n/document-locale-context';
import { useTranslation } from 'react-i18next';
import { useMarketingSession } from '@/app/components/marketing/marketing-session-store';
import { sessionViewerKey, sessionViewerOf } from '@/app/lib/auth/session-guard';
import { useGymExpectedViewer } from './gym-viewer-context';
import MarketingQueryProvider from '@/app/components/marketing/marketing-query-provider';
import { SnackbarProvider } from '@/app/components/providers/snackbar-provider';
import { AuthModalProvider } from '@/app/components/providers/auth-modal-provider';

/** Loaded with an activated interaction; session ownership stays in MarketingRuntime. */
export default function GymInteractionProviders({ children }: { children: React.ReactNode }) {
  const expectedViewerKey = useGymExpectedViewer();
  const { session } = useMarketingSession();
  const { t, i18n } = useTranslation('common');
  const locale = useDocumentLocale();
  const [catalogsReady, setCatalogsReady] = useState(false);
  const [catalogFailure, setCatalogFailure] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (expectedViewerKey === undefined) {
      return;
    }
    let mounted = true;
    setCatalogFailure(false);
    void Promise.all(
      ['auth', 'feed'].map(async (namespace) => {
        const catalog = await loadCatalog(locale, namespace);
        if (mounted) {
          i18n.addResourceBundle(locale, namespace, catalog.default, true, true);
        }
      }),
    )
      .then(() => {
        if (mounted) {
          setCatalogsReady(true);
        }
      })
      .catch(() => {
        if (mounted) {
          setCatalogFailure(true);
        }
      });
    return () => {
      mounted = false;
    };
  }, [expectedViewerKey, i18n, locale, attempt]);
  const mismatch =
    expectedViewerKey !== undefined &&
    session.status !== 'loading' &&
    sessionViewerKey(sessionViewerOf(session.data)) !== expectedViewerKey;
  useEffect(() => {
    if (mismatch) {
      reloadGymViewerDocument();
    }
  }, [mismatch]);
  // Existing application consumers already own their providers.
  if (expectedViewerKey === undefined) {
    return children;
  }
  if (mismatch) {
    return null;
  }
  if (catalogFailure) {
    return <Button onClick={() => setAttempt((previous) => previous + 1)}>{t('actions.retry')}</Button>;
  }
  if (!catalogsReady || session.status === 'loading') {
    return <span role="status">{t('actions.loading')}</span>;
  }
  return (
    <MarketingQueryProvider>
      <SnackbarProvider>
        <AuthModalProvider>{children}</AuthModalProvider>
      </SnackbarProvider>
    </MarketingQueryProvider>
  );
}
