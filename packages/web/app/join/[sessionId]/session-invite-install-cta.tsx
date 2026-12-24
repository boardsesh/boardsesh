'use client';

import React from 'react';
import Box from '@mui/material/Box';
import StoreBadgeLink, { PAIRED_BADGE_HEIGHT } from '@/app/components/marketing/store-badge-link';
import type { StoreButtonLabels } from '@/app/components/marketing/store-install-buttons';
import { trackAppInstallClick } from '@/app/lib/track-app-install-click';
import { buildStoreUrl, type StoreLinkInput } from '@/app/lib/store-links';
import { useInboundCampaign } from '@/app/hooks/use-inbound-campaign';

export const SESSION_INVITE_CAMPAIGN = 'session-invite';

type SessionInviteInstallCtaProps = {
  sessionId?: string;
  labels: StoreButtonLabels;
};

/** Both stores are available before hydration, including in embedded browsers. */
export default function SessionInviteInstallCta({ sessionId, labels }: SessionInviteInstallCtaProps) {
  const storeLink: StoreLinkInput = {
    placement: 'join-page',
    campaign: SESSION_INVITE_CAMPAIGN,
    linkDetail: sessionId,
    inbound: useInboundCampaign(),
  };

  return (
    <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
      {(['ios', 'android'] as const).map((store) => (
        <StoreBadgeLink
          key={store}
          store={store}
          href={buildStoreUrl(store, storeLink)}
          labels={labels}
          height={PAIRED_BADGE_HEIGHT}
          onClick={() =>
            trackAppInstallClick({
              platform: store,
              source: store === 'ios' ? 'app-store' : 'google-play',
              placement: 'join-page',
              sessionId,
            })
          }
        />
      ))}
    </Box>
  );
}
