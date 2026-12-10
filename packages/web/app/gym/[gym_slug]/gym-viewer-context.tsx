'use client';

import { reloadGymViewerDocument } from './gym-viewer-navigation';

import React, { createContext, useContext, useEffect } from 'react';
import { useMarketingSession } from '@/app/components/marketing/marketing-session-store';
import { sessionViewerKey, sessionViewerOf } from '@/app/lib/auth/session-guard';

const GymViewerContext = createContext<string | undefined>(undefined);
export function GymViewerProvider({
  expectedViewerKey,
  children,
}: {
  expectedViewerKey: string;
  children: React.ReactNode;
}) {
  const { session } = useMarketingSession();
  const mismatch =
    session.status !== 'loading' && sessionViewerKey(sessionViewerOf(session.data)) !== expectedViewerKey;
  useEffect(() => {
    if (mismatch) {
      reloadGymViewerDocument();
    }
  }, [mismatch]);
  // Retire both copied server content and queued action islands before a new viewer can act.
  if (mismatch) {
    return null;
  }
  return <GymViewerContext.Provider value={expectedViewerKey}>{children}</GymViewerContext.Provider>;
}
export const useGymExpectedViewer = () => useContext(GymViewerContext);
