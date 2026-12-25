import { betaLinkReport, linkReviewItem } from '../../dev/fixtures/link-reviews';
import type { ComponentStory, StoryModule } from '../../dev/stories/types';
import type { BetaLinkReportReason } from '../../lib/link-reports/beta-link-report-requests';
import { LinkReportsView, type LinkReportsViewProps, type LinkReviewRow } from './LinkReportsView';
import { TakeOffSheet } from './TakeOffSheet';

// The admins' queue of reported Instagram and TikTok links (#9124).

const noop = () => {};

const twice = linkReviewItem({
  reports: [
    betaLinkReport({ note: 'This is the one to the left of it.' }),
    betaLinkReport({ id: '2', reason: 'DID_NOT_AGREE', note: 'That is me in the back.', reporter: null }),
  ],
});
const cameBack = linkReviewItem({
  climbUuid: 'story-long',
  climbName: 'A Very Long Name for a Very Short Climb on a Very Steep Board',
  link: 'https://www.tiktok.com/@samantha/video/7300000000000000001',
  postedBy: 'samantha.vandenberghe.kowalczyk',
  reports: [
    betaLinkReport({ id: '9', reason: 'SPAM', note: 'Now it is an ad for shoes.' }),
    betaLinkReport({ id: '5', outcome: 'LEAVE_ON' }),
  ],
});
const gone = linkReviewItem({
  climbUuid: 'story-gone',
  climbName: null,
  boardType: 'tension',
  link: 'https://www.instagram.com/p/StoryTwo/',
  thumbnail: null,
  postedBy: null,
  addedBy: null,
  isOnClimb: false,
});
const fromTheBoard = linkReviewItem({
  climbUuid: 'story-list',
  climbName: 'Floats Your Boat',
  link: 'https://www.instagram.com/p/StoryThree/',
  addedBy: null,
});
const rows: LinkReviewRow[] = [
  { item: twice, state: 'idle' },
  { item: cameBack, state: 'changed' },
  { item: gone, state: 'working' },
  { item: fromTheBoard, state: 'failed' },
];

const queue = (name: string, changes: Partial<LinkReportsViewProps> = {}): ComponentStory => ({
  name,
  layout: 'fullscreen',
  render: () => (
    <LinkReportsView
      rows={rows}
      isOffline={false}
      isRefreshing={false}
      isLoadingMore={false}
      placard={null}
      onRefresh={noop}
      onEndReached={noop}
      onOpen={noop}
      onTakeOff={noop}
      onLeaveOn={noop}
      {...changes}
    />
  ),
});

const takeOff = (name: string, reason: BetaLinkReportReason, hasFailed: boolean): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: ({ onReady }) => (
    <TakeOffSheet
      item={linkReviewItem({ reports: [betaLinkReport({ reason })] })}
      isOffline={false}
      isWorking={false}
      hasFailed={hasFailed}
      onTakeOff={noop}
      onClose={noop}
      onPresented={onReady}
    />
  ),
});

const stories: StoryModule = {
  title: 'Community / Reported links',
  stories: {
    queue: queue('Four links'),
    empty: queue('Nothing waits', { rows: [] }),
    takeOff: takeOff('Off every climb', 'DID_NOT_AGREE', false),
    takeOffThisClimb: takeOff('Off this climb only', 'NOT_THE_CLIMB', false),
    takeOffFailed: takeOff('It did not save', 'SPAM', true),
  },
};
export default stories;
