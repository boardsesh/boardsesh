import { gymNoticeReport, gymNoticeReviewItem } from '../../dev/fixtures/gym-notice-reviews';
import type { ComponentStory, StoryModule } from '../../dev/stories/types';
import { AdminsOnly } from '../moderation/use-queue-gate';
import { QueueLoading } from '../moderation/use-queue-placard';
import { OfflineState } from '../OfflineState';
import { GymNoticeReviewView, type GymNoticeReviewRow, type GymNoticeReviewViewProps } from './GymNoticeReviewView';

// The admins' queue of reported gym notices (#9631).

const noop = () => {};

const live = gymNoticeReviewItem({
  reports: [
    gymNoticeReport({ note: 'This is an advert, not news from the gym.' }),
    gymNoticeReport({ id: '2', reporter: null }),
    gymNoticeReport({ id: '3', reason: 'ABUSE', outcome: 'KEEP' }),
  ],
});
const replaced = gymNoticeReviewItem({
  noticeUuid: 'replaced',
  gymName: 'Internationales Kletterzentrum Oberammergau-Unterkirchen',
  body: 'We are resetting the whole board on Tuesday. '.repeat(6).trim(),
  author: null,
  isLive: false,
});
const many = gymNoticeReviewItem({
  noticeUuid: 'many',
  waitingReports: 63,
  reports: Array.from({ length: 50 }, (_, at) => gymNoticeReport({ id: String(at + 1) })),
});

const rows: GymNoticeReviewRow[] = [
  { item: live, state: 'idle' },
  { item: replaced, state: 'failed' },
];

const queue = (name: string, changes: Partial<GymNoticeReviewViewProps> = {}): ComponentStory => ({
  name,
  layout: 'fullscreen',
  render: () => (
    <GymNoticeReviewView
      rows={rows}
      isOffline={false}
      isRefreshing={false}
      isLoadingMore={false}
      placard={null}
      onRefresh={noop}
      onEndReached={noop}
      onOpenGym={noop}
      onOpenAuthor={noop}
      onRemove={noop}
      onKeep={noop}
      {...changes}
    />
  ),
});

const stories: StoryModule = {
  title: 'Community / Reported gym notices',
  stories: {
    queue: queue('One that is up, one that was replaced'),
    many: queue('More reports than the card shows', { rows: [{ item: many, state: 'working' }] }),
    empty: queue('Nothing waits', { rows: [] }),
    loading: queue('Loading', { rows: [], placard: <QueueLoading /> }),
    noSignal: queue('No signal', { rows: [], placard: <OfflineState reason="offline" onRetry={noop} /> }),
    adminsOnly: { name: 'Not an admin', layout: 'fullscreen', render: () => <AdminsOnly /> },
  },
};
export default stories;
