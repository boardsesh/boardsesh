import type { ComponentStory, StoryModule } from '../../dev/stories/types';
import { BlockedClimbersView, type BlockedClimbersViewProps } from './BlockedClimbersView';

const noop = () => {};
const blockedAt = '2026-12-20T10:00:00.000Z';
const CLIMBERS = [
  { id: 'morgan', displayName: 'Morgan', avatarUrl: null, blockedAt },
  { id: 'sam', displayName: 'Samantha Vandenberghe-Kowalczyk', avatarUrl: null, blockedAt },
  { id: 'nameless', displayName: null, avatarUrl: null, blockedAt },
];

const list = (name: string, changes: Partial<BlockedClimbersViewProps> = {}): ComponentStory => ({
  name,
  layout: 'fullscreen',
  render: () => (
    <BlockedClimbersView
      climbers={CLIMBERS}
      isOffline={false}
      busyId={null}
      trouble={null}
      onUnblock={noop}
      {...changes}
    />
  ),
});

const stories: StoryModule = {
  title: 'Settings / Blocked climbers',
  stories: {
    list: list('Three climbers'),
    nobody: list('Nobody', { climbers: [] }),
    unblocking: list('One is being unblocked', { busyId: 'morgan' }),
    failed: list('Did not work', { trouble: 'failed' }),
    offline: list('No signal', { isOffline: true }),
  },
};
export default stories;
