'use client';

import ReferralPrompt from '@/app/components/referrals/referral-prompt';

import React, { useLayoutEffect } from 'react';
import { useWsAuthToken } from '@/app/hooks/use-ws-auth-token';
import { consentAccountTransport } from '../consent/consent-account-transport';
import MarketingQueryProvider from './marketing-query-provider';
import { publishMarketingConsentTransport, useMarketingSession } from './marketing-session-store';

function ConsentTokenBridge() {
  const { token, error } = useWsAuthToken();
  const { session } = useMarketingSession();
  const tokenFailed = error !== null && !token;
  useLayoutEffect(() => {
    publishMarketingConsentTransport(token, consentAccountTransport, session, tokenFailed);
  }, [token, session, tokenFailed]);
  return null;
}
export default function MarketingConsentSync() {
  return (
    <MarketingQueryProvider>
      <ConsentTokenBridge />
      <ReferralPrompt />
    </MarketingQueryProvider>
  );
}
