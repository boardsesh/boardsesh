import type { ComponentStory, StoryModule } from '../../dev/stories/types';
import type { GymNotice } from '../../lib/gym-notices/gym-notice-requests';
import { GymNoticeComposerView, type GymNoticeComposerViewProps } from './GymNoticeComposerView';

// Where a gym's staff write to their climbers (#3664). Cancel and Post are in the route's own bar.

const noop = () => {};
const DRAFT = 'New set on the 12x12 this Friday, V2 to V8.';
const NOTICE: GymNotice = {
  uuid: 'story-notice',
  gymUuid: 'story-gym',
  body: 'The left side is still drying, so give it a day.',
  createdAt: '2026-12-29T09:00:00.000Z',
  expiresAt: '2027-01-12T09:00:00.000Z',
  postedByStaff: true,
  viewerCanRemove: true,
};

const composer = (name: string, props: Partial<GymNoticeComposerViewProps> = {}): ComponentStory => ({
  name,
  layout: 'fullscreen',
  render: () => (
    <GymNoticeComposerView
      written={DRAFT}
      onWrite={noop}
      length={props.written?.length ?? DRAFT.length}
      isPosting={false}
      trouble={null}
      notice={null}
      onReport={noop}
      onRemove={noop}
      {...props}
    />
  ),
});

const stories: StoryModule = {
  title: 'Gyms / Post a notice',
  stories: {
    empty: composer('Nothing written yet', { written: '' }),
    draft: composer('A draft'),
    replaces: composer('One is up already', { notice: NOTICE }),
    tooLong: composer('Too long', { written: 'We are resetting the whole board on Tuesday. '.repeat(7).trim() }),
    link: composer('There is a link in it', { written: 'Book at rockcellar.com', trouble: 'link' }),
    limit: composer('Three today already', { trouble: 'limit', notice: NOTICE }),
    offline: composer('No signal', { trouble: 'offline' }),
  },
};
export default stories;
