import { useEffect, useState, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CLAIM_REFERRAL,
  REFERRAL_DASHBOARD,
  REFERRAL_ELIGIBILITY,
  SEARCH_REFERRAL_CREATORS,
  type ReferralCreator,
  type ReferralDashboard,
  type ReferralEligibility,
} from '@boardsesh/shared-schema/referrals';
import { getHttpClient } from '../graphql/client';
import { isAttributionAuthorityGranted, subscribeConsent } from '../consent-state';
import { clearInvitation, invitationFor, subscribeToInvitation } from './invitation';
import { consumePlayInvite, installInvite, subscribeToPlayInvite } from './play';

export const dashboardKey = (userId: string) => ['referralDashboard', userId] as const;
const eligibilityKey = (userId: string) => ['referralEligibility', userId] as const;

export function useReferralDashboard(userId: string) {
  return useQuery({
    queryKey: dashboardKey(userId),
    queryFn: async () => {
      const result = await getHttpClient().request<{ referralDashboard: ReferralDashboard }>(REFERRAL_DASHBOARD);
      return result.referralDashboard;
    },
    retry: 1,
    gcTime: 0,
    staleTime: 0,
  });
}

/** The local timer hides stale controls. The server owns the actual cut-off. */
export function useEligibility(userId: string) {
  const query = useQuery({
    queryKey: eligibilityKey(userId),
    queryFn: async () => {
      const result = await getHttpClient().request<{ referralEligibility: ReferralEligibility }>(REFERRAL_ELIGIBILITY);
      return result.referralEligibility;
    },
    staleTime: 15_000,
    retry: 1,
  });
  const deadline = query.data?.canClaim ? Date.parse(query.data.deadline) : null;
  const [expired, setExpired] = useState<number>();
  useEffect(() => {
    if (!deadline) {
      return;
    }
    const timer = setTimeout(() => setExpired(deadline), Math.max(0, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [deadline]);
  return { ...query, eligible: !!deadline && expired !== deadline };
}

/** An explicit link tap after installation wins over even a late Play response.
 * A deliberate dismissal cancels suggestions from Play, not later direct links. */
export function useInvitation(userId: string, eligible: boolean, dismissed: boolean) {
  const granted = useSyncExternalStore(subscribeConsent, isAttributionAuthorityGranted, () => false);
  const [link, setLink] = useState<string | null>(null);
  const [play, setPlay] = useState<string | null>(null);
  const canReadPlay = eligible && !dismissed && granted && Platform.OS === 'android';

  useEffect(() => {
    if (!eligible) {
      return;
    }
    let version = 0;
    function read() {
      const attempt = ++version;
      void invitationFor(userId)
        .then((name) => {
          if (attempt === version) {
            setLink(name);
          }
        })
        .catch(() => {});
    }
    const remove = subscribeToInvitation(read);
    read();
    return () => {
      version++;
      remove();
    };
  }, [userId, eligible]);

  useEffect(() => {
    if (!canReadPlay) {
      return;
    }
    let active = true;
    function read() {
      void installInvite(userId)
        .then((name) => {
          if (active && isAttributionAuthorityGranted()) {
            setPlay(name);
          }
        })
        .catch(() => {});
    }
    const remove = subscribeToPlayInvite(read);
    read();
    return () => {
      active = false;
      remove();
    };
  }, [canReadPlay, userId]);
  return link ?? (canReadPlay ? play : null);
}

export function useCreatorSearch(userId: string, input: string) {
  const term = input.trim().replace(/^@/, '');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQuery(term), 300);
    return () => clearTimeout(timer);
  }, [term]);
  const enabled = term === query && /^[a-zA-Z0-9._]{1,30}$/.test(query);
  const matches = useQuery({
    queryKey: ['referralCreators', userId, query],
    enabled,
    queryFn: async () => {
      const result = await getHttpClient().request<{ searchReferralCreators: ReferralCreator[] }>(
        SEARCH_REFERRAL_CREATORS,
        { query },
      );
      return result.searchReferralCreators;
    },
    retry: false,
    staleTime: 60_000,
  });
  return enabled ? (matches.data ?? []) : [];
}

export function useClaim(userId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (name: string | null) => {
      const { claimReferral } = await getHttpClient().request<{ claimReferral: boolean }>(CLAIM_REFERRAL, { name });
      if (!claimReferral && name !== null) {
        void client.invalidateQueries({ queryKey: eligibilityKey(userId) });
        throw new Error('referral unavailable');
      }
    },
    onSuccess: async (_, name) => {
      clearInvitation(userId);
      if (Platform.OS === 'android') {
        // A storage failure must not turn a confirmed server claim into a failure.
        await consumePlayInvite(userId).catch(() => {});
      }
      client.setQueryData<ReferralEligibility>(
        eligibilityKey(userId),
        (previous) =>
          previous && {
            ...previous,
            dismissed: true,
            canClaim: name === null && previous.canClaim,
          },
      );
    },
  });
}
