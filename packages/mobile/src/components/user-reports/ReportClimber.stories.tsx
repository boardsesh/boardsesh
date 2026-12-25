import type { ComponentStory, StoryModule } from '../../dev/stories/types';
import type { ReportState } from '../report-problem/use-report';
import ReportClimberSheet from './ReportClimberSheet';

// Reporting a climber from their profile or from a video (#9121). Nothing is sent anywhere.

const noop = () => {};
const WRITING: ReportState = { kind: 'writing', trouble: null };

type Changes = { state?: ReportState; isOffline?: boolean; isBlocked?: boolean; climberName?: string | null };

const report = (
  name: string,
  { state = WRITING, isOffline = false, isBlocked = false, climberName = 'Morgan' }: Changes = {},
): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: ({ onReady }) => (
    <ReportClimberSheet
      climberName={climberName}
      isBlocked={isBlocked}
      state={state}
      isOffline={isOffline}
      onSend={noop}
      onBlockAgain={noop}
      onClose={noop}
      onPresented={onReady}
    />
  ),
});

const stories: StoryModule = {
  title: 'Community / Report a climber',
  stories: {
    report: report('Report'),
    longName: report('A long name', { climberName: 'Samantha Vandenberghe-Kowalczyk' }),
    nameless: report('Without a name', { climberName: null }),
    alreadyBlocked: report('Blocked already', { isBlocked: true }),
    offline: report('No signal', { isOffline: true }),
    failed: report('Did not go through', { state: { kind: 'writing', trouble: 'failed' } }),
    sent: report('Sent', { state: { kind: 'sent', wasGone: false, block: 'not-asked' } }),
    sentAndBlocked: report('Sent and blocked', { state: { kind: 'sent', wasGone: false, block: 'blocked' } }),
    blockFailed: report('Sent, not blocked', { state: { kind: 'sent', wasGone: false, block: 'failed' } }),
    blockFailedOffline: report('Sent, not blocked, no signal', {
      state: { kind: 'sent', wasGone: false, block: 'failed' },
      isOffline: true,
    }),
    blockingAgain: report('Sent, blocking again', { state: { kind: 'blocking', wasGone: false } }),
    gone: report('Gone by then', { state: { kind: 'sent', wasGone: true, block: 'gone' } }),
  },
};
export default stories;
