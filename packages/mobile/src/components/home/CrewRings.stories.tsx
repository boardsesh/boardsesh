import { useMemo, type ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { theirVideo } from '../../dev/fixtures/videos';
import type { StoryModule } from '../../dev/stories/types';
import { i18n } from '../../lib/i18n';
import type { LiveCardModel } from '../live-sessions/live-session-model';
import type { CrewRingItem } from './crew-rings';
import { CrewRingsRow } from './CrewRingsRow';
import { HomeStory } from './Home.stories';

const noop = () => {};

const session = (viewerIsMember: boolean): LiveCardModel => ({
  sessionId: 'story-session',
  startedAtMs: 0,
  host: null,
  participants: [],
  participantCount: 2,
  followedParticipantIds: [],
  viewerIsMember,
  boardUuid: null,
  boardName: 'Kilter Fullride',
  boardType: 'kilter',
  gymName: 'Blochaus',
  angle: 40,
  sendCount: 3,
  hardestSendGrade: null,
  currentClimbName: null,
  currentClimbGrade: null,
  reasons: ['FOLLOWING_USER'],
});
const live = (userId: string, displayName: string, isOwn = false): CrewRingItem => ({
  kind: 'live',
  userId,
  displayName,
  avatarUrl: null,
  session: session(isOwn),
});
const video = (userId: string, displayName: string | null, newCount: number): CrewRingItem => ({
  kind: 'video',
  userId,
  displayName,
  avatarUrl: null,
  newCount,
  videos: [theirVideo({ id: `story-${userId}` })],
  latestPostedAt: '2026-12-29T10:00:00.000Z',
});

const LIVE = [live('maya', 'Maya Ruiz'), live('tom', 'Tom Baker', true)];
const VIDEOS = [
  video('priya', 'Priya Nair', 2),
  video('max', 'Maximiliana Featherstonehaugh', 7),
  video('jun', 'Jun Kato', 0),
  video('nameless', null, 0),
];
const MANY = [
  ...LIVE,
  ...Array.from({ length: 16 }, (_, index) => video(`many-${index}`, `Climber ${index + 1}`, index < 9 ? 1 : 0)),
];

function InSpanish({ children }: { children: ReactNode }) {
  const instance = useMemo(() => i18n.cloneInstance({ lng: 'es' }), []);
  return <I18nextProvider i18n={instance}>{children}</I18nextProvider>;
}

const stories: StoryModule = {
  title: 'Home / Crew rings',
  stories: {
    both: {
      name: 'Home: two on a wall, two with new videos, two watched',
      layout: 'fullscreen',
      tab: 'home',
      readiness: 'explicit',
      render: (controls) => (
        <HomeStory {...controls} sections={<CrewRingsRow rings={[...LIVE, ...VIDEOS]} onPress={noop} />} />
      ),
    },
    liveOnly: { name: 'On a wall now only', render: () => <CrewRingsRow rings={LIVE} onPress={noop} /> },
    videoOnly: { name: 'Videos only', render: () => <CrewRingsRow rings={VIDEOS} onPress={noop} /> },
    spanish: {
      name: 'Spanish: the widest Live badge, twice side by side',
      render: () => (
        <InSpanish>
          <CrewRingsRow rings={[...LIVE, ...VIDEOS]} onPress={noop} />
        </InSpanish>
      ),
    },
    many: { name: 'Eighteen climbers', render: () => <CrewRingsRow rings={MANY} onPress={noop} /> },
    holdingPlace: {
      name: 'On its way, with rings last time',
      render: () => <CrewRingsRow rings={[]} isHoldingPlace onPress={noop} />,
    },
    empty: {
      name: 'Home without anybody: nothing is drawn',
      layout: 'fullscreen',
      tab: 'home',
      readiness: 'explicit',
      render: (controls) => <HomeStory {...controls} sections={<CrewRingsRow rings={[]} onPress={noop} />} />,
    },
  },
};
export default stories;
