import { useTranslation } from 'react-i18next';
import { STORY_CLIMBS } from '../../dev/fixtures/climbs';
import { NarrowPhone } from '../../dev/stories/NarrowPhone';
import { PostScene, type PostSceneProps } from '../../dev/stories/PostScene';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { AlwaysDark } from '../../providers/theme-provider';
import { ActivityIndicator } from '../ActivityIndicator';
import { storyColors } from '../story-player/story-palette';
import type { SeveralDraft } from './open-post-video';
import { PostPage } from './PostPage';
import { severalBar } from './several-bar';

// The look at a video before it is posted. A spray wall photo stands in for the footage.

type WrongProps = StoryRenderControls & { is: 'crop' | 'trim' };
function Wrong({ is, ...controls }: WrongProps) {
  const { t } = useTranslation('video');
  return <PostScene {...controls} problem={is === 'crop' ? t('post.notCropped') : t('post.outsideTrim')} />;
}
const wrong = (name: string, is: WrongProps['is']): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => (
    <AlwaysDark>
      <Wrong {...controls} is={is} />
    </AlwaysDark>
  ),
});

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
    filed: post('Filed for them: is this your send?', { index: 1, look: ['finish'] }),
    answered: post('They said themselves that it is a send', { index: 2 }),
    afterAttempt: post('The one before it was an attempt', {
      index: 2,
      total: 3,
      look: ['finish'],
      isAfterAttempt: true,
    }),
    needsCrop: post('It has to be cropped', { index: 1, look: ['crop'], clip: { width: 1536, height: 2048 } }),
    sideways: post('Filmed sideways', { index: 1, look: ['crop'], clip: { width: 1920, height: 1080 } }),
    cropping: post('Filmed sideways, in Crop', {
      index: 1,
      look: ['crop'],
      clip: { width: 1920, height: 1080 },
      startsInCrop: true,
    }),
    needsTrim: post('Over a minute', {
      index: 1,
      look: ['long'],
      clipMs: 120_000,
      saved: { startMs: 24_000, endMs: 98_000 },
    }),
    marked: post('Over a minute: they pressed Next', {
      index: 1,
      look: ['long'],
      clipMs: 120_000,
      saved: { startMs: 24_000, endMs: 98_000 },
      isStripMarked: true,
    }),
    noLog: post('No log fits', { index: 1, look: ['log'] }),
    unsure: post('Nobody could say which log', { index: 1, look: ['unsure'] }),
    changedInPhotos: post('Changed in Photos', { index: 1, look: ['changed'] }),
    waiting: post('The log is still being saved', { canGoOn: false }),
    oneComing: coming('One of theirs is still loading', { ids: ['one'], climbName: STORY_CLIMBS[0].name }),
    severalComing: coming('Several sends are still loading', {
      ids: ['one', 'two', 'three'],
      climbName: STORY_CLIMBS[0].name,
    }),
    sessionComing: coming('A session: its sends are still loading', { session: 'session' }),
    longName: post('A long climb name, with everything there is to say', {
      name: 'Right Hand First, Then Everything Else You Have Left',
      index: 1,
      look: ['finish', 'crop', 'long', 'unsure'],
      clipMs: 90_000,
    }),
    notCropped: wrong('The crop didn’t work', 'crop'),
    outsideTrim: wrong('More of the video than they kept', 'trim'),
    narrow: post('At 375 points', { index: 1, look: ['finish', 'crop'] }, true),
  },
};
export default stories;
