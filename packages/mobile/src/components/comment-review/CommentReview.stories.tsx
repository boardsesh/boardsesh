import { commentReport, commentReviewItem } from '../../dev/fixtures/comment-reviews';
import type { ComponentStory, StoryModule } from '../../dev/stories/types';
import { AdminsOnly } from '../moderation/use-queue-gate';
import { QueueLoading, useQueuePlacard } from '../moderation/use-queue-placard';
import { OfflineState } from '../OfflineState';
import { CommentReviewView, type CommentReviewRow, type CommentReviewViewProps } from './CommentReviewView';

// The admins' queue of reported comments (#9146).

const noop = () => {};

const onVideo = commentReviewItem({
  repliesTo: 'Third session on this one, finally stuck the crux.',
  reports: [
    commentReport({ note: 'He writes this under every video of hers.' }),
    commentReport({ id: '2', reason: 'SPAM', reporter: null }),
    commentReport({ id: '3', reporter: { id: 'robin', displayName: 'Robin', avatarUrl: null } }),
  ],
});
const edited = commentReviewItem({
  commentUuid: 'edited',
  entityType: 'tick',
  author: { id: 'samantha', displayName: 'Samantha Vandenberghe-Kowalczyk' },
  body: 'Nice send.',
  reports: [
    commentReport({
      id: '9',
      reason: 'OTHER',
      note: 'She changed it after I asked her to.',
      bodyThen: 'You only got it because nobody was watching.',
    }),
    commentReport({ id: '5', outcome: 'KEEP' }),
  ],
  postingStopped: true,
});
const onGym = commentReviewItem({
  commentUuid: 'gym',
  entityType: 'gym',
  author: { id: 'nameless', displayName: null },
  body: 'Cheap holds, free shipping. Message me.',
  reports: [commentReport({ reason: 'SPAM' })],
});
const onSession = commentReviewItem({
  commentUuid: 'session',
  entityType: 'session',
  author: { id: 'kai', displayName: 'Kai' },
  body: 'Her kid goes to the school next to the gym.',
  reports: [commentReport({ reason: 'CHILD_OR_PRIVATE' })],
});
const deleted = commentReviewItem({
  commentUuid: 'deleted',
  body: null,
  commentedAt: null,
  reports: [
    commentReport({ bodyThen: 'You climb like a fridge.' }),
    commentReport({ id: '2', reason: 'OTHER', note: 'Look at the name.', bodyThen: 'You climb like a fridge.' }),
  ],
});
const editedThenDeleted = commentReviewItem({
  commentUuid: 'edited-then-deleted',
  entityType: 'climb',
  body: null,
  commentedAt: null,
  author: { id: 'robin', displayName: 'Robin' },
  reports: [
    commentReport({ bodyThen: 'Whoever set this should quit.' }),
    commentReport({ id: '2', reason: 'SPAM', bodyThen: 'Buy my holds.' }),
  ],
});
const REASONS = ['ABUSE', 'SPAM', 'ABUSE', 'OTHER', 'ABUSE'] as const;
const many = commentReviewItem({
  commentUuid: 'many',
  waitingReports: 63,
  reports: Array.from({ length: 50 }, (_, at) =>
    commentReport({ id: String(at + 1), reason: REASONS[at % REASONS.length] }),
  ),
});

const idle = (...items: CommentReviewRow['item'][]): CommentReviewRow[] =>
  items.map((item) => ({ item, state: 'idle' }));
const rows: CommentReviewRow[] = [
  { item: onVideo, state: 'idle' },
  { item: edited, state: 'changed' },
  { item: onGym, state: 'working' },
  { item: onSession, state: 'failed' },
];

const queue = (name: string, changes: Partial<CommentReviewViewProps> = {}): ComponentStory => ({
  name,
  layout: 'fullscreen',
  render: () => (
    <CommentReviewView
      rows={rows}
      openingUuid={null}
      busyClimberId={null}
      isOffline={false}
      isRefreshing={false}
      isLoadingMore={false}
      placard={null}
      onRefresh={noop}
      onEndReached={noop}
      onOpenProfile={noop}
      onOpenPlace={noop}
      onRemove={noop}
      onKeep={noop}
      onSetPosting={noop}
      {...changes}
    />
  ),
});

const OLDER_SERVER = Object.assign(new Error('no such field'), {
  response: { errors: [{ extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } }] },
});
/** It had an answer once, so this is not about the signal. */
const Failed = ({ error }: { error?: Error }) =>
  useQueuePlacard({ status: 'error', fetchStatus: 'idle', data: {}, error }, noop);

const stories: StoryModule = {
  title: 'Community / Reported comments',
  stories: {
    queue: queue('Four comments'),
    gone: queue('Deleted by whoever wrote it', { rows: idle(deleted, editedThenDeleted) }),
    many: queue('More reports than the card shows', { rows: idle(many) }),
    opening: queue('A video is on its way', { rows: idle(onVideo, onGym), openingUuid: onVideo.commentUuid }),
    offline: queue('No signal, with the queue open', { rows: idle(onVideo, onGym), isOffline: true }),
    empty: queue('Nothing waits', { rows: [] }),
    loading: queue('Loading', { rows: [], placard: <QueueLoading /> }),
    noSignal: queue('No signal', { rows: [], placard: <OfflineState reason="offline" onRetry={noop} /> }),
    loadFailed: queue('It did not load', { rows: [], placard: <Failed /> }),
    olderServer: queue('The server doesn’t know it yet', { rows: [], placard: <Failed error={OLDER_SERVER} /> }),
    adminsOnly: { name: 'Not an admin', layout: 'fullscreen', render: () => <AdminsOnly /> },
  },
};
export default stories;
