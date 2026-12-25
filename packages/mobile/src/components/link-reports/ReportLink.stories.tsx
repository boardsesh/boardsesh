import type { ComponentStory, StoryModule } from '../../dev/stories/types';
import type { ReportState } from '../report-problem/use-report';
import ReportLinkSheet from './ReportLinkSheet';

// Reporting a link to Instagram or TikTok on a climb (#9124). Nothing is sent anywhere.

const noop = () => {};
const REEL = 'https://www.instagram.com/reel/DAbCdEfGhIj/';
const TIKTOK = 'https://www.tiktok.com/@kaiclimbs/video/7300000000000000000';

type Changes = {
  state?: ReportState;
  isOffline?: boolean;
  link?: string;
  poster?: string | null;
  climbName?: string;
};

const report = (
  name: string,
  {
    state = { kind: 'writing', trouble: null },
    isOffline = false,
    link = REEL,
    poster = 'kaiclimbs',
    climbName = 'Left Hand First',
  }: Changes = {},
): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: ({ onReady }) => (
    <ReportLinkSheet
      link={{ link, foreign_username: poster }}
      climbName={climbName}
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
  title: 'Community / Report a link',
  stories: {
    report: report('Report'),
    tiktok: report('On TikTok', { link: TIKTOK }),
    longNames: report('Long names', {
      poster: 'samantha.vandenberghe.kowalczyk',
      climbName: 'The one with the really bad left hand crimp',
    }),
    nameless: report('Without a name', { poster: null }),
    offline: report('No signal', { isOffline: true }),
    sending: report('On its way', { state: { kind: 'sending' } }),
    failed: report('Did not go through', { state: { kind: 'writing', trouble: 'failed' } }),
    tooMany: report('Too many reports', { state: { kind: 'writing', trouble: 'busy' } }),
    sent: report('Sent', { state: { kind: 'sent', wasGone: false, block: 'not-asked' } }),
    gone: report('Gone by then', { state: { kind: 'sent', wasGone: true, block: 'not-asked' } }),
  },
};
export default stories;
