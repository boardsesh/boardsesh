'use client';

import React, { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useSession } from 'next-auth/react';
import { FOLLOW_GYM, UNFOLLOW_GYM } from '@boardsesh/graphql/operations';
import { gymPageCtaClicked } from '@boardsesh/analytics';
import GymInteractionProviders from './gym-interaction-providers';
import { useWsAuthToken } from '@/app/hooks/use-ws-auth-token';
import Box from '@mui/material/Box';
import FollowButton from '@/app/components/ui/follow-button';
import { trackGymFunnelEvent } from '@/app/lib/gym-funnel-analytics';

export type GymFollowButtonProps = {
  initialToggle?: boolean;
  gymUuid: string;
  ownerId: string;
  isFollowedByMe: boolean;
};

// Hoisted: a pure function of its argument, so it has no reason to be rebuilt
// per render. `useFollowToggle` lists it in `handleToggle`'s deps, and a fresh
// identity there gives every consumer a new callback on every render.
const gymFollowVariables = (gymUuid: string) => ({ input: { gymUuid } });

/**
 * Client island: the Follow control on the public gym page. Reuses the same
 * FollowButton the preview sheet mounts, so the state, optimistic toggle, and
 * copy stay identical. Hidden for the gym's owner (you don't follow your own
 * gym) and, via FollowButton itself, for signed-out visitors.
 */
function GymFollowFlow({ gymUuid, ownerId, isFollowedByMe, initialToggle }: GymFollowButtonProps) {
  const { t } = useTranslation('boards');
  const { data: session } = useSession();
  const { token, isAuthenticated } = useWsAuthToken();
  const container = useRef<HTMLDivElement>(null);
  const toggled = useRef(false);
  useEffect(() => {
    if (!initialToggle || !token || toggled.current) {
      return;
    }
    const button = container.current?.querySelector('button');
    if (!button) {
      return;
    }
    toggled.current = true;
    button.focus();
    button.click();
  }, [initialToggle, token]);
  const currentUserId = session?.user?.id ?? null;

  // One event per accepted click. NOT onFollowChange — that fires again on
  // rollback, so a failed follow would also report an unfollow.
  const reportFollowClick = useCallback(() => {
    trackGymFunnelEvent(gymPageCtaClicked({ cta: 'follow', gymUuid }));
  }, [gymUuid]);

  if (!isAuthenticated || (currentUserId && currentUserId === ownerId)) {
    return null;
  }

  return (
    <Box ref={container}>
      <FollowButton
        entityId={gymUuid}
        initialIsFollowing={isFollowedByMe}
        followMutation={FOLLOW_GYM}
        unfollowMutation={UNFOLLOW_GYM}
        entityLabel={t('gymEntity.follow.entityLabel')}
        getFollowVariables={gymFollowVariables}
        onToggleClick={reportFollowClick}
      />
    </Box>
  );
}

export default function GymFollowRuntime(props: GymFollowButtonProps) {
  return (
    <GymInteractionProviders>
      <GymFollowFlow {...props} />
    </GymInteractionProviders>
  );
}
