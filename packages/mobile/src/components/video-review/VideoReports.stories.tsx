import { reviewItem, videoReport } from '../../dev/fixtures/video-reviews';
import type { ComponentStory, StoryModule } from '../../dev/stories/types';
import { TakeDownSheet } from './TakeDownSheet';
import { VideoReportsView, type ReviewRow, type VideoReportsViewProps } from './VideoReportsView';

// The admins' queue (#9077). One flat colour stands in for the videos.

const noop = () => {};
const STOPPED = {
  climber: { id: 'robin', displayName: 'Robin', avatarUrl: null },
  stoppedAt: '2026-12-20T10:00:00.000Z',
};

const hidden = reviewItem({
  reports: [
    videoReport({ note: 'I never said yes to this.' }),
    videoReport({ id: 'report-2', reason: 'OTHER', note: 'Shows the door code.', reporter: null }),
  ],
});
const appeal = reviewItem({
  video: { id: 'video-2', removedReason: 'ABUSE', appeal: 'WAITING' },
  reports: [videoReport({ reason: 'ABUSE', outcome: 'TAKE_DOWN' })],
  appealNote: 'It is just me falling off, with a rude word.',
  postingStopped: true,
});
const offWall = reviewItem({
  video: { id: 'video-3', removedReason: 'WALL_OWNER' },
  reports: [videoReport({ reason: 'NOT_THE_CLIMB' })],
});
const up = reviewItem({
  video: { id: 'video-4', removedReason: null },
  reports: [videoReport({ reason: 'NOT_THE_CLIMB', hidVideo: false })],
});
const rows: ReviewRow[] = [
  { item: hidden, state: 'idle' },
  { item: appeal, state: 'changed' },
  { item: offWall, state: 'working' },
  { item: up, state: 'failed' },
];

const queue = (name: string, changes: Partial<VideoReportsViewProps> = {}): ComponentStory => ({
  name,
  layout: 'fullscreen',
  render: () => (
    <VideoReportsView
      rows={rows}
      stops={[STOPPED]}
      hasMoreStops={false}
      isLoadingStops={false}
      busyClimberId={null}
      isOffline={false}
      isRefreshing={false}
      isLoadingMore={false}
      placard={null}
      onRefresh={noop}
      onEndReached={noop}
      onMoreStops={noop}
      onAllowPosting={noop}
      onWatch={noop}
      onTakeDown={noop}
      onLeaveUp={noop}
      onSetPosting={noop}
      {...changes}
    />
  ),
});

const stories: StoryModule = {
  title: 'Community / Reported videos',
  stories: {
    queue: queue('Four videos'),
    empty: queue('Nothing waits', { rows: [], stops: [] }),
    takeDown: {
      name: 'Take one down',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => (
        <TakeDownSheet
          item={hidden}
          isOffline={false}
          isWorking={false}
          hasFailed={false}
          onTakeDown={noop}
          onClose={noop}
          onPresented={onReady}
        />
      ),
    },
  },
};
export default stories;
