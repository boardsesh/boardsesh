import {
  CREW_BOARD,
  HOME_WALL,
  NAMED_BOARD,
  ownVideo,
  takenDown,
  theirVideo,
  WALL_SIZE,
} from '../../dev/fixtures/videos';
import type { ComponentStory, StoryModule } from '../../dev/stories/types';
import { VideoPageScene, type VideoMoment, type VideoPageSceneProps } from '../../dev/stories/VideoPageScene';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { RAIL_BUTTON_IDS, type RailButtonId, type RailLayout } from '../../lib/video-rail';
import { AlwaysDark } from '../../providers/theme-provider';

const player = (
  name: string,
  video: ShownVideo,
  moment: VideoMoment,
  more: Omit<VideoPageSceneProps, 'video' | 'moment' | 'onReady' | 'onError'> = {},
): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => (
    <AlwaysDark>
      <VideoPageScene {...controls} {...more} video={video} moment={moment} />
    </AlwaysDark>
  ),
});
const theirs = theirVideo();
const longNames = theirVideo({
  climb: { ...theirs.climb, name: 'The Long Way Round the Left Side of the Prow', difficulty: '8b/V13' },
  climber: { id: 'story-long', displayName: 'Maximiliana Featherstonehaugh-Montgomery', avatarUrl: null },
});
const longGym = theirVideo({
  board: {
    ...NAMED_BOARD,
    name: 'Kilter Fullride',
    gymName: 'Boulderhalle am alten Güterbahnhof Berlin-Friedrichshain',
  },
});
const posting = ownVideo({ kind: 'uploading', safeToLeave: true, pausedWhileAway: false }, 43);
const failed = ownVideo({ kind: 'failed', reason: 'kept-dropping', canTryAgain: true }, 43);
const needsRules = ownVideo({ kind: 'failed', reason: 'rules', canTryAgain: true });
const likedBy = (isLiked: boolean, count: number) => theirVideo({ like: { liked: isLiked, count } });
const liked = likedBy(true, 13);
const alsoAReel = theirVideo({ linksElsewhere: ['https://www.instagram.com/reel/story/'] });
const at = 7;
const WHITE_WALL = '#EDEDE8';
const rail = (order: readonly RailButtonId[], hidden: readonly RailButtonId[] = []): RailLayout => {
  const isShown = (id: RailButtonId) => !hidden.includes(id);
  const visible = {
    like: isShown('like'),
    comments: isShown('comments'),
    compare: isShown('compare'),
    climbLater: isShown('climbLater'),
    climb: isShown('climb'),
  };
  return { order, visible };
};

const stories: StoryModule = {
  title: 'Beta videos / Player',
  stories: {
    playing: player('Playing', theirs, 'playing', { at }),
    slow: player('Slower than 1×: nothing in front', theirs, 'slow', { at }),
    fast: player('At 2×', theirs, 'fast', { at }),
    paused: player('Paused', theirs, 'paused', { at }),
    firstPause: player('The first pause ever: what a drag does', theirs, 'paused', { at, isFirstPause: true }),
    dragging: player('A finger drags', theirs, 'dragging', { at: 9.4 }),
    holding: player('A finger holds', theirs, 'holding', { at }),
    allSpeeds: player('All speeds at all times, from Settings', theirs, 'playing', { at, hasAllSpeeds: true }),
    playingOnWhite: player('Playing, on a white wall', theirs, 'playing', { at, footage: WHITE_WALL }),
    pausedOnWhite: player('Paused, on a white wall', theirs, 'paused', { at, footage: WHITE_WALL }),
    longNames: player('Long names', longNames, 'playing', { at }),
    boardNotKnown: player('From a profile, board not on this phone', theirs, 'playing', { at, isKnown: false }),
    loading: player('Loading', theirs, 'loading'),
    error: player('Can not be reached', theirs, 'error'),
    expired: player('Its link ran out', theirs, 'expired', { at }),
    gone: player('Deleted meanwhile', theirs, 'gone'),
    getting: player('Getting it for Compare', theirs, 'getting'),
    alsoAReel: player('Also a reel: ⋯ has Open on Instagram', alsoAReel, 'playing', { at }),
    atGym: player('On a named board in a gym', theirs, 'playing', { at }),
    atLongGym: player('In a gym with a long name', longGym, 'playing', { at }),
    unnamed: player('On a board without a name', theirVideo({ board: null }), 'playing', { at }),
    sized: player('It only says how big the wall was', theirVideo({ board: null, wallSize: WALL_SIZE }), 'playing', {
      at,
    }),
    yours: player('Yours', ownVideo({ kind: 'live' }), 'playing', { at }),
    yoursOnlyYou: player('Yours: on a log that only you see', ownVideo({ kind: 'live' }), 'playing', {
      at,
      audience: 'only_me',
    }),
    yoursNoBoard: player('Yours: without a board', { ...ownVideo({ kind: 'live' }), board: null }, 'playing', { at }),
    yoursBoardFailed: player('Yours: the new board did not save', ownVideo({ kind: 'live' }), 'paused', {
      at,
      sheet: 'board-failed',
    }),
    yoursAtHome: player(
      'Yours: on a board others don’t see',
      { ...ownVideo({ kind: 'live' }), board: HOME_WALL },
      'playing',
      { at },
    ),
    yoursWithCrew: player(
      'Yours: on a board that not everyone can open',
      { ...ownVideo({ kind: 'live' }), board: CREW_BOARD },
      'playing',
      { at },
    ),
    yoursLost: player(
      'Yours: on a board you can’t open anymore',
      { ...ownVideo({ kind: 'live' }), board: null, namesLostBoard: true },
      'playing',
      { at },
    ),
    asks: player('Yours: on mobile data', ownVideo({ kind: 'mobile-data-question' }), 'playing', { at }),
    posting: player('Yours: posting, 43%', posting, 'playing', { at }),
    failed: player('Yours: did not post', failed, 'paused'),
    hidden: player('Yours: hidden while we check', ownVideo(takenDown('CHECKING')), 'paused', { at }),
    takenDown: player('Yours: taken down', ownVideo(takenDown('DID_NOT_AGREE')), 'paused', { at }),
    needsRules: player('Yours: the rules come first', needsRules, 'paused'),
    liked: player('Liked', liked, 'playing', { at }),
    notLikedWithCount: player('Not liked, with 12 likes', likedBy(false, 12), 'playing', { at }),
    bigCount: player('1,234 likes', likedBy(false, 1234), 'playing', { at }),
    railReordered: player('The buttons in another order', liked, 'playing', {
      at,
      railLayout: rail(['climb', 'comments', 'like', 'compare']),
    }),
    railOneHidden: player('Compare hidden: it is in ⋯', liked, 'playing', {
      at,
      railLayout: rail(RAIL_BUTTON_IDS, ['compare']),
    }),
    railAllHidden: player(
      'Every button hidden: the names get the room',
      { ...longNames, like: liked.like },
      'playing',
      {
        at,
        railLayout: rail(RAIL_BUTTON_IDS, RAIL_BUTTON_IDS),
      },
    ),
    attempt: player('A private attempt: not posted', ownVideo({ kind: 'live' }), 'playing', { at, attempt: {} }),
    attemptSend: player('A private send, with Post', ownVideo({ kind: 'live' }), 'playing', {
      at,
      attempt: { isSend: true },
    }),
    attemptLinked: player('A private attempt that stays in their photos', ownVideo({ kind: 'live' }), 'playing', {
      at,
      attempt: { isLinked: true },
    }),
    attemptAway: player('A private send in storage that is not connected', ownVideo({ kind: 'live' }), 'error', {
      attempt: { isSend: true, isAway: true },
    }),
    attemptInCloud: player('A private attempt that is in iCloud', ownVideo({ kind: 'live' }), 'error', {
      attempt: { trouble: 'cloud', isLinked: true },
    }),
    attemptGone: player('A private send that was deleted from their photos', ownVideo({ kind: 'live' }), 'error', {
      attempt: { isSend: true, trouble: 'gone', isLinked: true },
    }),
    likeBurst: player('Just after a double tap: the heart, held still', liked, 'playing', { at, hasBurst: true }),
  },
};
export default stories;
