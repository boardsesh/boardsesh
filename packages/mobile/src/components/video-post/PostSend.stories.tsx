import { useTranslation } from 'react-i18next';
import { STORY_CLIMBS } from '../../dev/fixtures/climbs';
import { climbLog } from '../../dev/fixtures/climb-logs';
import { CREW_BOARD, HOME_WALL, NAMED_BOARD } from '../../dev/fixtures/videos';
import { NarrowPhone } from '../../dev/stories/NarrowPhone';
import { NEW_LOG_PLACE, PostScene, type PostSceneProps } from '../../dev/stories/PostScene';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { AlwaysDark } from '../../providers/theme-provider';
import { ActivityIndicator } from '../ActivityIndicator';
import { storyColors } from '../story-player/story-palette';
import type { SeveralDraft } from './open-post-video';
import { PostPage } from './PostPage';
import { severalBar } from './several-bar';

// Post, for one send and for several. A spray wall photo stands in for the footage.

const onBoard = (board: typeof NAMED_BOARD | null) => ({ board: { board, boardName: 'kilter' } });
/** Made without a signal, so the server has no name for it yet. */
const BEING_SAVED = climbLog('temp-story');

function CropFailed(controls: StoryRenderControls) {
  const { t } = useTranslation('video');
  return <PostScene {...controls} problem={t('post.notCropped')} />;
}

const post = (name: string, props: PostSceneProps = {}, isNarrow = false): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => (
    <AlwaysDark>
      {isNarrow ? (
        <NarrowPhone>
          <PostScene {...controls} {...props} />
        </NarrowPhone>
      ) : (
        <PostScene {...controls} {...props} />
      )}
    </AlwaysDark>
  ),
});

/** The page before the first send is read. */
function Coming({ several }: { several: SeveralDraft['several'] }) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  return (
    <AlwaysDark>
      <PostPage bar={severalBar({ several, post: t('post.post'), onClose: () => {} })}>
        <ActivityIndicator accessibilityLabel={common('actions.loading')} color={storyColors.secondaryLabel} />
      </PostPage>
    </AlwaysDark>
  );
}
const coming = (name: string, several: object): ComponentStory => ({
  name,
  layout: 'fullscreen',
  render: () => <Coming several={several as SeveralDraft['several']} />,
});

const stories: StoryModule = {
  title: 'Beta videos / Post a send',
  stories: {
    one: post('One send'),
    captioned: post('Climb name visible in the footage', { captioned: true }),
    newLog: post('With a new log', { place: NEW_LOG_PLACE }),
    loading: post('The logbook is still loading', {
      place: { on: { kind: 'getting', hasFailed: false } },
      who: 'sendBatch.whoLog',
      canPost: false,
    }),
    logsFailed: post('The logbook didn’t load', {
      place: { on: { kind: 'getting', hasFailed: true } },
      who: 'sendBatch.whoLog',
      canPost: false,
    }),
    unseen: post('The log it came from isn’t in the logbook yet', {
      place: { on: { kind: 'unseen' } },
      who: 'sendBatch.whoLog',
    }),
    fits: post('The server picks the log', {
      place: { on: { kind: 'waiting' }, onPress: null },
      who: 'sendBatch.whoLog',
    }),
    whichLog: post('Nobody knows when it was filmed, so they say which log', {
      place: { on: { kind: 'which' } },
      who: 'sendBatch.whoLog',
      canPost: false,
    }),
    beingSaved: post('The log is still being saved', {
      place: { on: { kind: 'log', log: BEING_SAVED } },
      canPost: false,
    }),
    noBoards: post('No board has the climb', { place: { board: null } }),
    noBoard: post('No board picked yet', { place: onBoard(null) }),
    homeWall: post('A board only its climber can name', { place: onBoard(HOME_WALL) }),
    crewBoard: post('A board that not everyone can open', { place: onBoard(CREW_BOARD) }),
    followers: post('A log for followers', { who: 'post.followers' }),
    onlyMe: post('A log only they see', { who: 'post.onlyYou' }),
    several: post('Several sends: the first of three to check', { index: 1 }),
    last: post('Several sends: the last of three to check', { index: 3 }),
    firstToCheck: post('Two of three need a look: the first', { index: 1, total: 2, look: ['unsure'] }),
    onlyOneToCheck: post('One of three needs a look', { index: 1, total: 1, look: ['log'], place: NEW_LOG_PLACE }),
    needsCrop: post('To check: not 9:16', { index: 1, total: 2, look: ['crop'], clip: { width: 1536, height: 2048 } }),
    needsTrim: post('To check: over a minute', { index: 1, total: 2, look: ['long'], clipMs: 90_000 }),
    changedInPhotos: post('To check: changed in Photos', { index: 1, total: 2, look: ['changed'] }),
    oneComing: coming('One of theirs is still loading', { ids: ['one'], climbName: STORY_CLIMBS[0].name }),
    severalComing: coming('Several sends are still loading', {
      ids: ['one', 'two', 'three'],
      climbName: STORY_CLIMBS[0].name,
    }),
    sessionComing: coming('A session: its sends are still loading', { session: 'session' }),
    longName: post('To check: a long climb name', {
      name: 'Right Hand First, Then Everything Else You Have Left',
      index: 1,
      total: 2,
      look: ['crop', 'unsure'],
    }),
    long: post('A video of 1:30', { clipMs: 90_000 }),
    longSend: post('A saved send of 74 seconds', { clipMs: 120_000, saved: { startMs: 24_000, endMs: 98_000 } }),
    notCropped: {
      name: 'The crop didn’t work',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => (
        <AlwaysDark>
          <CropFailed {...controls} />
        </AlwaysDark>
      ),
    },
    narrow: post('One send at 375 points', {}, true),
    narrowNewLog: post('A new log at 375 points', { place: NEW_LOG_PLACE }, true),
    narrowSeveral: post('Several sends at 375 points', { index: 1, look: ['crop', 'unsure'] }, true),
  },
};
export default stories;
