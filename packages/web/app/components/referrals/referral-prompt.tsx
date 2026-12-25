'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { useBrowserSession } from '@/app/components/providers/session-provider';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { REFERRAL_ELIGIBILITY, type ReferralEligibility } from '@boardsesh/shared-schema/referrals';
import { useWsAuthToken } from '@/app/hooks/use-ws-auth-token';
import { createGraphQLHttpClient } from '@/app/lib/graphql/client';
import { detectLocale } from '@/app/lib/i18n/detect-locale';
import { clearInvitation, readInvitation } from '@/app/lib/referral-invitation';

const Invitation = dynamic(() => import('./referral-invitation'), { ssr: false });

/**
 * Pages that ask for one thing of their own. Settings has its own manual entry. A link from an
 * email shows an auth page under its `/api/links/auth/...` address.
 */
const PAGES_WITHOUT_PROMPT = /^\/(?:auth|admin|oauth|settings|developers|api\/links)(?:\/|$)/;

/** Only mount the prompt on regular pages. */
export default function ReferralPrompt({ settings = false }: { settings?: boolean }) {
  const pathname = usePathname();
  const { data: session, status } = useBrowserSession();
  const { strippedPath } = detectLocale(pathname ?? '/');
  if (status !== 'authenticated' || !session?.user.id || (!settings && PAGES_WITHOUT_PROMPT.test(strippedPath))) {
    return null;
  }
  const owner = JSON.stringify([session.user.id, session.authSessionId]);
  return <ReferralEligibilityCheck key={owner} owner={owner} settings={settings} />;
}

function ReferralEligibilityCheck({ owner, settings }: { owner: string; settings: boolean }) {
  const { token } = useWsAuthToken();
  const client = useQueryClient();
  const [expired, setExpired] = useState(false);
  const [invitation, setInvitation] = useState(readInvitation);
  const [confirmed, setConfirmed] = useState(false);
  const queryKey = ['referral-eligibility', owner];
  const { data: eligibility } = useQuery({
    queryKey,
    enabled: Boolean(token),
    queryFn: async () => {
      const result = await createGraphQLHttpClient(token).request<{ referralEligibility: ReferralEligibility }>(
        REFERRAL_ELIGIBILITY,
      );
      return result.referralEligibility;
    },
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });

  // Other tabs and Expo web can replace the cookie while this tab is
  // inactive. A restored history entry must also read the latest suggestion.
  useEffect(() => {
    const sync = () => setInvitation(readInvitation());
    window.addEventListener('focus', sync);
    window.addEventListener('pageshow', sync);
    return () => {
      window.removeEventListener('focus', sync);
      window.removeEventListener('pageshow', sync);
    };
  }, []);

  useEffect(() => {
    if (!eligibility) {
      return;
    }
    if (!eligibility.canClaim) {
      if (!confirmed) {
        clearInvitation(invitation);
      }
      return;
    }
    const timer = window.setTimeout(() => setExpired(true), Math.max(0, Date.parse(eligibility.deadline) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [eligibility, invitation, confirmed]);

  if (!token || !eligibility || expired) {
    return null;
  }
  if (!confirmed && (!eligibility.canClaim || (!settings && eligibility.dismissed && !invitation))) {
    return null;
  }

  function finish(accepted: boolean, original: string | null) {
    clearInvitation(original);
    setInvitation(null);
    setConfirmed(accepted);
    client.setQueryData<ReferralEligibility>(queryKey, (current) =>
      current ? { ...current, canClaim: !accepted && current.canClaim, dismissed: true } : current,
    );
  }

  return (
    <Invitation
      token={token}
      invitation={invitation}
      settings={settings}
      deadline={eligibility.deadline}
      confirmed={confirmed}
      finish={finish}
    />
  );
}
