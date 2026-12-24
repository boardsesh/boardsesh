import { useCallback, useState } from 'react';
import { takenDown } from '../../dev/fixtures/videos';
import type { ComponentStory, StoryModule } from '../../dev/stories/types';
import type { TakenDown } from '../../lib/climb-videos/shown-video';
import type { RulesTrouble } from '../../lib/video-post/video-rules';
import type { ReportState } from '../report-problem/use-report';
import BeforeYouPostSheet from '../video-post/BeforeYouPostSheet';
import ReportVideoSheet from './ReportVideoSheet';
import TakenDownSheet from './TakenDownSheet';

// The sheets about being fine with a video (#9077). Nothing in them is sent anywhere.

const noop = () => {};
const accept = async () => true;

const report = (name: string, state: ReportState, isOffline = false): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: ({ onReady }) => (
    <ReportVideoSheet
      climbName="Left Hand First"
      climberName="Morgan"
      state={state}
      isOffline={isOffline}
      onSend={noop}
      onBlockAgain={noop}
      onClose={noop}
      onPresented={onReady}
    />
  ),
});

function RulesStory({
  trouble = null,
  isOffline = false,
  onReady,
}: {
  trouble?: RulesTrouble | null;
  isOffline?: boolean;
  onReady: () => void;
}) {
  const [visible, setVisible] = useState(true);
  const close = useCallback(() => setVisible(false), []);
  return (
    <BeforeYouPostSheet
      visible={visible}
      isAgreeing={false}
      isOffline={isOffline}
      trouble={trouble}
      onAgree={close}
      onReadRules={noop}
      onClose={close}
      onFullyDismissed={noop}
      onPresented={onReady}
    />
  );
}

function TakenDownStory({ why, onReady }: { why: TakenDown; onReady: () => void }) {
  const [visible, setVisible] = useState(true);
  const close = useCallback(() => setVisible(false), []);
  return (
    <TakenDownSheet
      takenDown={why}
      visible={visible}
      isOffline={false}
      isAsking={false}
      trouble={null}
      onSave={noop}
      onAsk={accept}
      onDelete={close}
      onClose={close}
      onFullyDismissed={noop}
      onPresented={onReady}
    />
  );
}
const down = (name: string, why: TakenDown): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: ({ onReady }) => <TakenDownStory why={why} onReady={onReady} />,
});

const stories: StoryModule = {
  title: 'Beta videos / Reports and rules',
  stories: {
    report: report('Report', { kind: 'writing', trouble: null }),
    reportFailed: report('Report: did not go through', { kind: 'writing', trouble: 'failed' }),
    reportOffline: report('Report: no signal', { kind: 'writing', trouble: null }, true),
    reported: report('Reported', { kind: 'sent', wasGone: false, block: 'not-asked' }),
    reportedAndBlocked: report('Reported and blocked', { kind: 'sent', wasGone: false, block: 'blocked' }),
    blockFailed: report('Reported, not blocked', { kind: 'sent', wasGone: false, block: 'failed' }),
    beforeYouPost: {
      name: 'Before you post',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => <RulesStory onReady={onReady} />,
    },
    newerRules: {
      name: 'Before you post: the rules changed',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => <RulesStory onReady={onReady} trouble="newer" />,
    },
    rulesOffline: {
      name: 'Before you post: no signal',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => <RulesStory onReady={onReady} isOffline />,
    },
    checking: down('Hidden for now', takenDown('CHECKING')),
    takenDown: down('Taken down', takenDown('DID_NOT_AGREE')),
    appealWaiting: down('Taken down: we look again', takenDown('ABUSE', { until: null, appeal: 'WAITING' })),
    appealDeclined: down('Taken down: it stays down', takenDown('OTHER', { appeal: 'DECLINED' })),
    offTheWall: down('Off a Spraywall', takenDown('WALL_OWNER')),
  },
};
export default stories;
