// The moderation feed, as ONE root-stack modal rather than a copy per tab.
//
// Three surfaces link here — the More tab's Community row, a `proposal_*`
// notification from either tab, and the play drawer's Community section — and
// the last one is why the route lives at the root. `/play` is itself a root
// `transparentModal`, so a push aimed at a tab stack lands BENEATH the player:
// a dead tap and a screen nobody can reach (docs/mobile/mobile-sheets-vs-routes.md,
// "Pushing a route from INSIDE a modal route"). A root `modal` card presents
// above whatever is already open, so one route serves all three.
//
// Deep links: a notification about a proposal lands here with that proposal's
// uuid. If it is in the loaded pages the list scrolls to it and outlines it; if
// it isn't (it's page 6 of the queue) the climb's own proposals are fetched and
// the matching one is pinned above the feed.
//
// The `climb-moderation-kill` switch is enforced INSIDE `ModerationFeedScreen`,
// not here: a notification sent before the takedown still opens this route, and
// a screen that says so beats a route that 404s or a queue nobody can act on.
// Keeping the gate in the screen also covers any future host of it.

import { HighlightShareHost } from '../src/components/highlight-share/HighlightShareHost';
import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ModerationFeedScreen } from '../src/components/moderation/ModerationFeedScreen';
import { ModerationHeader } from '../src/components/moderation/ModerationHeader';
import { holdUntilLaunchReady } from '../src/components/launch-update/hold-until-launch-ready';

type Params = {
  /** Proposal to scroll to and outline (from a notification or the play drawer). */
  proposalUuid?: string;
  climbUuid?: string;
  boardType?: string;
};

function ModerationRoute() {
  const params = useLocalSearchParams<Params>();
  const { t } = useTranslation('climbs');

  return (
    <>
      <ModerationHeader title={t('mobile.moderation.title')} />
      <HighlightShareHost />
      <ModerationFeedScreen
        highlightProposalUuid={params.proposalUuid}
        climbUuid={params.climbUuid}
        boardType={params.boardType}
      />
    </>
  );
}

// iOS presents this route as a native modal, above the launch update
// placeholder, and a URL can open it on a cold start. Held until launch is
// ready so a gate reload cannot land mid-tap (#6006).
export default holdUntilLaunchReady(ModerationRoute, { header: 'visible' });
