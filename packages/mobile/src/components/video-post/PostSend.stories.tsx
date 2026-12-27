import { useMemo, useState } from 'react';
import { useSharedValue } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { defaultEdit } from '@boardsesh/video-edit';
import { CLIMB_LOGS } from '../../dev/fixtures/climb-logs';
import { HOME_WALL, NAMED_BOARD } from '../../dev/fixtures/videos';
import { LEFT_HAND_FIRST } from '../../dev/fixtures/your-videos';
import { NarrowPhone } from '../../dev/stories/NarrowPhone';
import { StoryFootage, storyStills } from '../../dev/stories/StoryFootage';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryPhotos } from '../../dev/stories/use-story-photos';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { AlwaysDark } from '../../providers/theme-provider';
import type { ClimbVideoBoard } from '../../lib/video-post/climb-video-requests';
import { climbLine } from '../video-compare/climb-line';
import { PostSendView } from './PostSendView';
import type { NewLog } from './use-save-new-log';
import { useVideoEdit } from './use-video-edit';
import { VideoFrame } from './VideoFrame';

// Posting a send without the editor (3.0): mock-ups. A spray wall photo stands in for the footage.

const noop = () => {};
const PORTRAIT = 9 / 16;
const CLIP_MS = 20_000;
const [LOG] = CLIMB_LOGS;
const SOUND_OFF = { ...defaultEdit(CLIP_MS), muted: true };

type PostProps = StoryRenderControls & {
  isNewLog?: boolean;
  /** Null for one that isn't picked yet. */
  board?: ClimbVideoBoard | null;
  /** Which of three sends. Undefined for a send on its own. */
  index?: number;
};

function Post({ isNewLog = false, board = NAMED_BOARD, index, onReady, onError }: PostProps) {
  const { t } = useTranslation('video');
  const { formatGrade } = useGradeFormat();
  const photos = useStoryPhotos(onError);
  const editor = useVideoEdit(CLIP_MS, noop, undefined, SOUND_OFF);
  const playhead = useSharedValue(6_000);
  const [form, setForm] = useState<NewLog>({ status: 'send', tries: 3 });
  const stills = useMemo(() => storyStills(photos ?? [], 1), [photos]);
  if (!photos) {
    return null;
  }
  const total = 3;
  const onward = () => {
    if (index === undefined) {
      return { kind: 'send' as const, label: t('post.post') };
    }
    return index < total
      ? { kind: 'forward' as const, label: t('yours.next') }
      : { kind: 'send' as const, label: t('yours.post', { number: total }) };
  };
  return (
    <PostSendView
      climbName={LEFT_HAND_FIRST.name}
      climbLine={climbLine(LEFT_HAND_FIRST, formatGrade, t)}
      step={index === undefined ? null : { index, total, onLeaveOut: noop }}
      clipMs={CLIP_MS}
      editor={editor}
      playback={{ isPlaying: false, canPlay: true, playhead, toggle: noop, look: noop, showCard: noop }}
      video={
        <VideoFrame aspect={PORTRAIT}>
          <StoryFootage photos={photos} shot={1} onDisplay={onReady} onError={onError} />
        </VideoFrame>
      }
      stills={stills}
      place={{
        on: isNewLog ? { kind: 'new', angle: 40, climbedAt: LOG.climbed_at } : { kind: 'log', log: LOG },
        audience: t('post.everyone'),
        board: { board, boardName: LEFT_HAND_FIRST.boardName },
        onPress: noop,
      }}
      newLog={isNewLog ? { form, onChange: setForm } : null}
      onCrop={noop}
      onCancel={noop}
      onward={{ ...onward(), onPress: noop }}
    />
  );
}

type Props = Omit<PostProps, 'onReady' | 'onError'>;
const post = (name: string, props: Props = {}, isNarrow = false): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => (
    <AlwaysDark>
      {isNarrow ? (
        <NarrowPhone>
          <Post {...controls} {...props} />
        </NarrowPhone>
      ) : (
        <Post {...controls} {...props} />
      )}
    </AlwaysDark>
  ),
});

const stories: StoryModule = {
  title: 'Beta videos / Post a send',
  stories: {
    one: post('One send'),
    newLog: post('With a new log', { isNewLog: true }),
    noBoard: post('No board picked yet', { board: null }),
    homeWall: post('A board only its climber can name', { board: HOME_WALL }),
    several: post('Several sends: the first of three', { index: 1 }),
    last: post('Several sends: the last of three', { index: 3 }),
    narrow: post('One send at 375 points', {}, true),
    narrowNewLog: post('A new log at 375 points', { isNewLog: true }, true),
    narrowSeveral: post('Several sends at 375 points', { index: 1 }, true),
  },
};
export default stories;
