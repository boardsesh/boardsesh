import type { GroupedNotification } from '@boardsesh/shared-schema';
import { STORY_BOARD, STORY_CLIMBS } from '../../dev/fixtures/climbs';
import { StoryPage, StoryPageLabel } from '../../dev/stories/StoryPage';
import type { StoryModule } from '../../dev/stories/types';
import { NotificationRow } from './NotificationRow';

const noop = () => {};
const [CLIMB] = STORY_CLIMBS;
const PEOPLE = ['Sam', 'Robin', 'Kim'].map((displayName) => ({ id: displayName, displayName, avatarUrl: null }));

let made = 0;
const notice = (changes: Partial<GroupedNotification>): GroupedNotification => {
  made += 1;
  return {
    uuid: `notice-${made}`,
    type: 'comment_on_climb_video',
    entityType: 'climb_video',
    entityId: 'story-video',
    actorCount: 1,
    actors: PEOPLE.slice(0, 1),
    isRead: false,
    createdAt: new Date(Date.now() - made * 47 * 60_000).toISOString(),
    climbName: 'Floats Your Boat',
    climbUuid: CLIMB.uuid,
    climbFrames: CLIMB.frames,
    climbLayoutId: STORY_BOARD.layoutId,
    boardType: STORY_BOARD.boardType,
    ...changes,
  };
};
const REPLY = { type: 'comment_reply', commentBody: 'Yes, right on the edge of it, see 0:05.' } as const;
const NO_CLIMB = { climbName: null, climbUuid: null, climbFrames: null, climbLayoutId: null, boardType: null } as const;
const GROUPS: [string, GroupedNotification[]][] = [
  [
    'Comments on their video',
    [
      notice({ commentBody: 'That heel at 0:07!' }),
      notice({ commentBody: 'Kneebar at 0:09?', actorCount: 5, actors: PEOPLE }),
      notice({ commentBody: null, actorCount: 5, actors: PEOPLE, isRead: true }),
      notice({
        commentBody: 'Try turning your hip in at 0:03 and pulling with the left heel before you move the right hand.',
        actors: [{ id: 'long', displayName: 'Maximiliana Featherstonehaugh-Montgomery', avatarUrl: null }],
      }),
    ],
  ],
  ['Replies to what they wrote', [notice(REPLY), notice({ ...REPLY, commentBody: null, isRead: true })]],
  [
    'Likes on their video',
    [
      notice({ type: 'vote_on_climb_video' }),
      notice({ type: 'vote_on_climb_video', actorCount: 5, actors: PEOPLE, isRead: true }),
    ],
  ],
  [
    'Without the climb',
    [
      notice({ ...NO_CLIMB, commentBody: 'So smooth' }),
      notice({ ...NO_CLIMB, commentBody: null, actorCount: 5, actors: PEOPLE }),
      notice({ ...NO_CLIMB, ...REPLY, isRead: true }),
    ],
  ],
];

const stories: StoryModule = {
  title: 'Notifications / Videos',
  stories: {
    rows: {
      name: 'Comments, replies and likes in the inbox',
      layout: 'fullscreen',
      render: () => (
        <StoryPage ground="plain">
          {GROUPS.flatMap(([label, rows]) => [
            <StoryPageLabel key={label}>{label}</StoryPageLabel>,
            ...rows.map((row) => <NotificationRow key={row.uuid} notification={row} onPress={noop} />),
          ])}
        </StoryPage>
      ),
    },
  },
};
export default stories;
