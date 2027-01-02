import { useEffect, useMemo } from 'react';
import { Image } from 'react-native';
import type { SessionDetailTick, SessionFeedParticipant } from '@boardsesh/shared-schema';
import { STORY_BOARD, STORY_CLIMBS } from '../../../dev/fixtures/climbs';
import { FLAT_STILL, theirVideo } from '../../../dev/fixtures/videos';
import { StoryClimbArtObserverProvider, StoryClimbThumbnail } from '../../../dev/stories/StoryClimbRow';
import { StoryPage } from '../../../dev/stories/StoryPage';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../../dev/stories/types';
import { useAllThere } from '../../../dev/stories/VideoPageScene';
import type { SessionBetaItem, SessionLinkItem, SessionVideoItem } from '../../../lib/climb-videos/session-page-videos';
import { SessionBetaFeature } from './SessionBetaFeature';
import { SessionBetaShelf } from './SessionBetaShelf';

// The videos on a session's page. Every still is one flat colour.

const noop = () => {};
const [CLIMB] = STORY_CLIMBS;
const { climb } = theirVideo();
const PEOPLE: readonly SessionFeedParticipant[] = ['Morgan', 'Kim', 'Maximiliana Featherstonehaugh'].map(
  (displayName, index) => ({
    userId: `story-climber-${index}`,
    displayName,
    avatarUrl: null,
    sends: 2,
    flashes: 1,
    attempts: 4,
  }),
);
const PARTICIPANTS = new Map(PEOPLE.map((person) => [person.userId, person]));

const tickOf = (
  id: string,
  name: string,
  who: number,
  changes: Partial<SessionDetailTick> = {},
): SessionDetailTick => ({
  uuid: `story-tick-${id}`,
  userId: PEOPLE[who].userId,
  climbUuid: CLIMB.uuid,
  climbName: name,
  boardType: STORY_BOARD.boardType,
  layoutId: STORY_BOARD.layoutId,
  renderBoard: {
    layoutId: STORY_BOARD.layoutId,
    sizeId: STORY_BOARD.sizeId,
    setIds: STORY_BOARD.setIds.split(',').map(Number),
  },
  angle: STORY_BOARD.angle,
  status: 'send',
  attemptCount: 3,
  difficulty: 16,
  difficultyName: '6a/V3',
  quality: null,
  isMirror: false,
  isBenchmark: false,
  isNoMatch: false,
  comment: null,
  frames: CLIMB.frames,
  setterUsername: null,
  climbedAt: '2026-10-26T10:00:00.000Z',
  upvotes: 0,
  ...changes,
});

function videoOf(tick: SessionDetailTick, seconds: number, likes = 0): SessionVideoItem {
  const { uuid, userId, climbName, difficultyName } = tick;
  const video = theirVideo({
    id: uuid,
    logUuid: uuid,
    climb: { ...climb, name: climbName ?? null, difficulty: difficultyName ?? null },
    climber: { id: userId, displayName: PARTICIPANTS.get(userId)?.displayName ?? '', avatarUrl: null },
    seconds,
    like: { liked: false, count: likes },
  });
  return { kind: 'video', key: uuid, video, largePosterUrl: null, tick };
}

function linkOf(tick: SessionDetailTick, link: string, thumbnail: string | null): SessionLinkItem {
  return {
    kind: 'link',
    key: link,
    tick,
    link: {
      climb_uuid: tick.climbUuid,
      link,
      foreign_username: 'samclimbs',
      thumbnail,
      angle: 40,
      is_listed: true,
      created_at: '2026-10-26T10:00:00.000Z',
      tick_uuid: tick.uuid,
      board_id: null,
    },
  };
}

const ONE = tickOf('one', 'Left Hand First', 0, { comment: 'Toe hook at last' });
const LONG = tickOf('long', 'The long way round to the very top hold', 2, {
  difficulty: 31,
  difficultyName: '8b+/V14',
  comment: 'Four evenings of falling off the same move, and then it went on the very first try of the day',
});
const VIDEOS: readonly SessionBetaItem[] = [
  videoOf(ONE, 24, 12),
  videoOf(tickOf('two', 'Slab Dog', 1), 31),
  videoOf(LONG, 71, 3),
];
const REEL = linkOf(tickOf('reel', 'Warm Hands', 1), 'https://www.instagram.com/reel/story/', FLAT_STILL);
const TIKTOK = linkOf(tickOf('tiktok', 'Pocket Change', 0), 'https://www.tiktok.com/@samclimbs/video/1', null);

type Controls = Pick<StoryRenderControls, 'onReady' | 'onError'>;

function Shelf({
  items,
  isMultiUser,
  onReady,
  onError,
}: Controls & { items: readonly SessionBetaItem[]; isMultiUser: boolean }) {
  useEffect(() => Image.getSize(FLAT_STILL, onReady, onError), [onReady, onError]);
  const canPlayAll = items.filter(({ kind }) => kind === 'video').length > 1;
  return (
    <StoryPage ground="grouped">
      <SessionBetaShelf
        items={items}
        participantById={PARTICIPANTS}
        isMultiUser={isMultiUser}
        onPlayAll={canPlayAll ? noop : null}
        onOpenVideo={noop}
        onOpenLink={noop}
        onOpenClimb={noop}
        onPosterError={noop}
      />
    </StoryPage>
  );
}

function Feature({ tick, onReady, onError }: Controls & { tick: SessionDetailTick }) {
  const isThere = useAllThere(['still', 'board'], onReady);
  useEffect(() => Image.getSize(FLAT_STILL, () => isThere('still'), onError), [isThere, onError]);
  const item = useMemo(() => videoOf(tick, 24), [tick]);
  return (
    <StoryClimbArtObserverProvider onDisplayed={() => isThere('board')} onError={onError}>
      <StoryPage ground="grouped">
        <SessionBetaFeature
          item={item}
          tick={tick}
          climber={PARTICIPANTS.get(tick.userId) ?? null}
          isMultiUser
          onOpenVideo={noop}
          onOpenClimb={noop}
          onPosterError={noop}
          Thumbnail={StoryClimbThumbnail}
        />
      </StoryPage>
    </StoryClimbArtObserverProvider>
  );
}

const shelf = (name: string, items: readonly SessionBetaItem[], isMultiUser = true): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => <Shelf {...controls} items={items} isMultiUser={isMultiUser} />,
});
const feature = (name: string, tick: SessionDetailTick): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => <Feature {...controls} tick={tick} />,
});

const stories: StoryModule = {
  title: 'Session / Beta',
  stories: {
    shelf: shelf('Several videos, with Play all', VIDEOS),
    links: shelf('A video, and two on Instagram and TikTok', [VIDEOS[0], REEL, TIKTOK]),
    onlyLink: shelf('Only a link, and one climber', [REEL], false),
    feature: feature('One video', ONE),
    longFeature: feature('One video with a long name and note', LONG),
    mirroredFeature: feature('One video of a mirrored climb', { ...ONE, isMirror: true }),
  },
};
export default stories;
