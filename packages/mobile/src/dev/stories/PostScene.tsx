import { useMemo, useState, type ReactNode } from 'react';
import { useSharedValue } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import {
  cropOf,
  defaultEdit,
  isCropped,
  LONGEST_MS,
  mostZoomOf,
  withCropFor,
  withLayout,
  type CropTools,
  type VideoLayout,
} from '@boardsesh/video-edit';
import { climbLine } from '../../components/video-compare/climb-line';
import { CropView } from '../../components/video-post/CropView';
import { PostSendView, type PostSendViewProps } from '../../components/video-post/PostSendView';
import { SavedTrimNote } from '../../components/video-post/SavedTrimNote';
import type { NewLog } from '../../components/video-post/use-save-new-log';
import { useVideoEdit } from '../../components/video-post/use-video-edit';
import { VideoFrame } from '../../components/video-post/VideoFrame';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { CLIMB_LOGS } from '../fixtures/climb-logs';
import { NAMED_BOARD } from '../fixtures/videos';
import { LEFT_HAND_FIRST } from '../fixtures/your-videos';
import { StoryFootage, storyStills } from './StoryFootage';
import type { StoryRenderControls } from './types';
import { useStoryPhotos } from './use-story-photos';

const noop = () => {};
const [LOG] = CLIMB_LOGS;
const UPRIGHT = { width: 1080, height: 1920 };
const TOOLS: CropTools = { canCrop: true, canZoom: true };

export const NEW_LOG_PLACE = { on: { kind: 'new', angle: 40, climbedAt: LOG.climbed_at } } as const;

export type PostSceneProps = {
  clip?: { width: number; height: number };
  clipMs?: number;
  /** The part they kept of a private video, when it is longer than a post. */
  saved?: { startMs: number; endMs: number };
  layout?: VideoLayout;
  tools?: CropTools;
  /** It opens in Crop, like a video that was filmed sideways. */
  startsInCrop?: boolean;
  place?: Partial<Pick<PostSendViewProps['place'], 'on' | 'board' | 'onPress'>>;
  /** Which of the texts about who can watch. */
  who?: 'post.everyone' | 'post.followers' | 'post.onlyYou' | 'sendBatch.whoLog' | 'sendBatch.whoWall';
  /** Which of `total` sends. Left out for a send on its own. */
  index?: number;
  making?: PostSendViewProps['making'];
  problem?: string | null;
  canPost?: boolean;
  notes?: ReactNode;
};

/** Post with a made-up video. Trim, sound, crop and the new log work here the way they do on the real screen. */
export function PostScene({
  clip = UPRIGHT,
  clipMs = 20_000,
  saved,
  layout,
  tools = TOOLS,
  startsInCrop = false,
  place,
  who = 'post.everyone',
  index,
  making = null,
  problem,
  canPost = true,
  notes,
  onReady,
  onError,
}: PostSceneProps & StoryRenderControls) {
  const { t } = useTranslation('video');
  const { formatGrade } = useGradeFormat();
  const photos = useStoryPhotos(onError);
  const [opened] = useState(() => {
    const trim = saved ? { startMs: Math.max(saved.startMs, saved.endMs - LONGEST_MS), endMs: saved.endMs } : null;
    return withCropFor({ ...defaultEdit(clipMs), ...(trim && { trim }), ...(layout && { layout }) }, clip, tools);
  });
  const editor = useVideoEdit(clipMs, noop, undefined, opened);
  const playhead = useSharedValue(clipMs / 3);
  const [isCropping, setCropping] = useState(startsInCrop);
  const [form, setForm] = useState<NewLog>({ status: 'send', tries: 3 });
  const stills = useMemo(() => storyStills(photos ?? [], 1, 9 / 16), [photos]);
  if (!photos) {
    return null;
  }
  const { edit, change } = editor;
  const aspect = clip.width / clip.height;
  const footage = <StoryFootage photos={photos} shot={1} onDisplay={onReady} onError={onError} />;
  if (isCropping) {
    return (
      <CropView
        aspect={aspect}
        first={cropOf(edit, aspect)}
        mostZoom={mostZoomOf(clip, tools)}
        onCancel={() => setCropping(false)}
        onDone={(crop) => {
          change((now) => withLayout(now, aspect, crop), 'crop');
          setCropping(false);
        }}
      >
        {footage}
      </CropView>
    );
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
  const audience = {
    'post.everyone': t('post.everyone'),
    'post.followers': t('post.followers'),
    'post.onlyYou': t('post.onlyYou'),
    'sendBatch.whoLog': t('sendBatch.whoLog'),
    'sendBatch.whoWall': t('sendBatch.whoWall'),
  }[who];
  const row = {
    on: { kind: 'log', log: LOG } as const,
    board: { board: NAMED_BOARD, boardName: LEFT_HAND_FIRST.boardName },
    onPress: noop,
    ...place,
  };
  return (
    <PostSendView
      climbName={LEFT_HAND_FIRST.name}
      climbLine={climbLine(LEFT_HAND_FIRST, formatGrade, t)}
      step={index === undefined ? null : { index, total, onLeaveOut: noop }}
      clipMs={clipMs}
      editor={editor}
      playback={{ isPlaying: false, canPlay: true, playhead, toggle: noop, look: noop, showCard: noop }}
      video={
        <VideoFrame aspect={aspect} crop={isCropped(edit, aspect) ? cropOf(edit, aspect) : null}>
          {footage}
        </VideoFrame>
      }
      stills={stills}
      place={{ ...row, audience }}
      newLog={row.on.kind === 'new' ? { form, onChange: setForm } : null}
      isPosting={making !== null}
      making={making}
      problem={problem}
      notes={
        <>
          {saved ? <SavedTrimNote saved={saved} posting={edit.trim} /> : null}
          {notes}
        </>
      }
      onCrop={tools.canCrop ? () => setCropping(true) : null}
      leading={{ kind: index !== undefined && index > 1 ? 'back' : 'cancel', onPress: noop }}
      onward={{ ...onward(), disabled: !canPost, onPress: noop }}
    />
  );
}
