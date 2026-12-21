import { useState } from 'react';
import type { StoryModule } from '../../dev/stories/types';
import type { CompClaimCodeState } from '../../lib/comps/comp-claim-code';
import { buildCompClaimLink } from '../../lib/comps/comp-claim-link';
import { CompClaimCodeSheetView } from './CompClaimCodeSheet';

// The claim code staff show a walk-in from the roster's ⋯ (epic #8916). The
// code below is a stand-in: scanning it opens the claim screen, which says the
// code is not valid.

const STORY_LINK = buildCompClaimLink('c3Rvcnk.c2lnbmF0dXJl', 'story-comp');
const NAME = 'Lucía Ortega';

function OpenClaimCodeSheet({ state, onReady }: { state: CompClaimCodeState; onReady: () => void }) {
  const [visible, setVisible] = useState(true);
  return (
    <CompClaimCodeSheetView
      visible={visible}
      name={NAME}
      state={state}
      onRenew={() => {}}
      onDismiss={() => setVisible(false)}
      onPresented={onReady}
    />
  );
}

const stories: StoryModule = {
  title: 'Comp setup / Claim code',
  stories: {
    ready: {
      name: 'Fresh code, 15 minutes left',
      readiness: 'explicit',
      render: ({ onReady }) => (
        <OpenClaimCodeSheet onReady={onReady} state={{ kind: 'ready', link: STORY_LINK, minutesLeft: 15 }} />
      ),
    },
    lastMinute: {
      name: 'Last minute',
      readiness: 'explicit',
      render: ({ onReady }) => (
        <OpenClaimCodeSheet onReady={onReady} state={{ kind: 'ready', link: STORY_LINK, minutesLeft: 1 }} />
      ),
    },
    expired: {
      name: 'Ran out: New code in the top bar',
      readiness: 'explicit',
      render: ({ onReady }) => <OpenClaimCodeSheet onReady={onReady} state={{ kind: 'expired' }} />,
    },
    making: {
      name: 'Making a code',
      readiness: 'explicit',
      render: ({ onReady }) => <OpenClaimCodeSheet onReady={onReady} state={{ kind: 'making' }} />,
    },
    failed: {
      name: 'No connection: Try again in the top bar',
      readiness: 'explicit',
      render: ({ onReady }) => <OpenClaimCodeSheet onReady={onReady} state={{ kind: 'failed' }} />,
    },
    linked: {
      name: 'Claimed: the entry has an account',
      readiness: 'explicit',
      render: ({ onReady }) => <OpenClaimCodeSheet onReady={onReady} state={{ kind: 'linked' }} />,
    },
  },
};

export default stories;
