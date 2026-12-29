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
  type VideoLayout,
} from '@boardsesh/video-edit';
import { climbLine } from '../../components/video-compare/climb-line';
import { CropView } from '../../components/video-post/CropView';
import { PostSendView, type PostSendViewProps } from '../../components/video-post/PostSendView';
import { SavedTrimNote } from '../../components/video-post/SavedTrimNote';
import type { NewLog } from '../../components/video-post/use-save-new-log';
import { useLookWords } from '../../components/video-post/use-look-words';
import { useVideoEdit } from '../../components/video-post/use-video-edit';
import { VideoFrame } from '../../components/video-post/VideoFrame';
import { useGradeFormat } from '../../hooks/use-grade-format';
import type { LookReason } from '../../lib/video-post/needs-a-look';
import { CLIMB_LOGS } from '../fixtures/climb-logs';
import { NAMED_BOARD } from '../fixtures/videos';
import { LEFT_HAND_FIRST } from '../fixtures/your-videos';
import { StoryFootage, storyStills } from './StoryFootage';
import type { StoryRenderControls } from './types';
import { useStoryPhotos } from './use-story-photos';

const noop = () => {};
/** How many were ticked. */
const SENDS = 3;
const [LOG] = CLIMB_LOGS;
const UPRIGHT = { width: 1080, height: 1920 };

export const NEW_LOG_PLACE = { on: { kind: 'new', angle: 40, climbedAt: LOG.climbed_at } } as const;

export type PostSceneProps = {
  name?: string;
  clip?: { width: number; height: number };
  clipMs?: number;
  /** The part they kept of a private video, when it is longer than a post. */
  saved?: { startMs: number; endMs: number };
  layout?: VideoLayout;
  /** It opens in Crop, like a video that was filmed sideways. */
  startsInCrop?: boolean;
  place?: Partial<Pick<PostSendViewProps['place'], 'on' | 'board' | 'onPress'>>;
  /** Which of the texts about who can watch. */
  who?: 'post.everyone' | 'post.followers' | 'post.onlyYou' | 'sendBatch.whoLog' | 'sendBatch.whoWall';
  /** Which of `total` that need a look. Left out for a send on its own. */
  index?: number;
  total?: number;
  /** Why it needs one. */
  look?: readonly LookReason[];
  problem?: string | null;
  canPost?: boolean;
  captioned?: boolean;
  notes?: ReactNode;
  opensOn?: PostSendViewProps['opensOn'];
};

/** Post with a made-up video. Trim, sound, crop and the new log work here the way they do on the real screen. */
export function PostScene({
  name = LEFT_HAND_FIRST.name,
  clip = UPRIGHT,
  clipMs = 20_000,
  saved,
  layout,
  startsInCrop = false,
  place,
  who = 'post.everyone',
  index,
  total = SENDS,
  look = [],
  problem,
  canPost = true,
  captioned = false,
  notes,
  opensOn,
  onReady,
  onError,
}: PostSceneProps & StoryRenderControls) {
  const { t } = useTranslation('video');
  const { formatGrade } = useGradeFormat();
  const lookWords = useLookWords();
  const photos = useStoryPhotos(onError);
  const [showTitle, setShowTitle] = useState(captioned);
  const [opened] = useState(() => {
    const trim = saved ? { startMs: Math.max(saved.startMs, saved.endMs - LONGEST_MS), endMs: saved.endMs } : null;
    return withCropFor({ ...defaultEdit(clipMs), ...(trim && { trim }), ...(layout && { layout }) }, clip);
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
  const playback = { isPlaying: false, canPlay: true, playhead, toggle: noop, look: noop, showCard: noop };
  const footage = <StoryFootage photos={photos} shot={1} onDisplay={onReady} onError={onError} />;
  if (isCropping) {
    return (
      <CropView
        aspect={aspect}
        first={cropOf(edit, aspect)}
        mostZoom={mostZoomOf(clip)}
        playback={playback}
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
  const onward = () => {
    if (index === undefined) {
      return { kind: 'send' as const, label: t('post.post') };
    }
    return index < total
      ? { kind: 'forward' as const, label: t('yours.next') }
      : { kind: 'send' as const, label: t('yours.post', { number: SENDS }) };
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
      climbName={name}
      climbLine={climbLine(LEFT_HAND_FIRST, formatGrade, t)}
      step={index === undefined ? null : { index, total, onLeaveOut: noop }}
      clipMs={clipMs}
      editor={editor}
      playback={playback}
      video={
        <VideoFrame aspect={aspect} crop={isCropped(edit, aspect) ? cropOf(edit, aspect) : null}>
          {footage}
        </VideoFrame>
      }
      stills={stills}
      place={{ ...row, audience }}
      newLog={row.on.kind === 'new' ? { form, onChange: setForm } : null}
      problem={problem}
      look={lookWords(look)}
      onDismissTitle={showTitle ? () => setShowTitle(false) : undefined}
      notes={
        <>
          {saved ? <SavedTrimNote saved={saved} posting={edit.trim} /> : null}
          {notes}
        </>
      }
      onCrop={() => setCropping(true)}
      opensOn={opensOn}
      leading={{ kind: index !== undefined && index > 1 ? 'back' : 'cancel', onPress: noop }}
      onward={{ ...onward(), disabled: !canPost, onPress: noop }}
    />
  );
}
