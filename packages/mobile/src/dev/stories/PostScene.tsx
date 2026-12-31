import { useMemo, useState } from 'react';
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
import { LastAttempt } from '../../components/video-post/LastAttempt';
import { PostSendView } from '../../components/video-post/PostSendView';
import { useLookWords } from '../../components/video-post/use-look-words';
import { useVideoEdit } from '../../components/video-post/use-video-edit';
import { VideoFrame } from '../../components/video-post/VideoFrame';
import { useGradeFormat } from '../../hooks/use-grade-format';
import type { LookReason } from '../../lib/video-post/needs-a-look';
import { LEFT_HAND_FIRST } from '../fixtures/your-videos';
import { StoryFootage, storyStills } from './StoryFootage';
import type { StoryRenderControls } from './types';
import { useStoryPhotos } from './use-story-photos';

const noop = () => {};
const UPRIGHT = { width: 1080, height: 1920 };

export type PostSceneProps = {
  name?: string;
  clip?: { width: number; height: number };
  clipMs?: number;
  /** The part they kept of a private video, when it is longer than a post. */
  saved?: { startMs: number; endMs: number };
  layout?: VideoLayout;
  /** It opens in Crop. */
  startsInCrop?: boolean;
  /** Which of `total` that need a look. Left out for a send on its own. */
  index?: number;
  total?: number;
  /** Why it needs one. `finish` is a send that was filed for them. */
  look?: readonly LookReason[];
  /** They pressed the button of one that is too long. */
  isStripMarked?: boolean;
  problem?: string | null;
  canGoOn?: boolean;
  /** The one before it was an attempt after all. */
  isAfterAttempt?: boolean;
};

/** A look at a made-up video. Trim, sound and crop work here the way they do on the real screen. */
export function PostScene({
  name = LEFT_HAND_FIRST.name,
  clip = UPRIGHT,
  clipMs = 20_000,
  saved,
  layout,
  startsInCrop = false,
  index,
  total = 2,
  look = [],
  isStripMarked = false,
  problem = null,
  canGoOn = true,
  isAfterAttempt = false,
  onReady,
  onError,
}: PostSceneProps & StoryRenderControls) {
  const { t } = useTranslation('video');
  const { formatGrade } = useGradeFormat();
  const lookWords = useLookWords();
  const photos = useStoryPhotos(onError);
  const [opened] = useState(() => {
    const trim = saved ? { startMs: Math.max(saved.startMs, saved.endMs - LONGEST_MS), endMs: saved.endMs } : null;
    return withCropFor({ ...defaultEdit(clipMs), ...(trim && { trim }), ...(layout && { layout }) }, clip);
  });
  const editor = useVideoEdit(clipMs, noop, undefined, opened);
  const playhead = useSharedValue(clipMs / 3);
  const [isCropping, setCropping] = useState(startsInCrop);
  const [needsCrop, setNeedsCrop] = useState(look.includes('crop'));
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
          setNeedsCrop(false);
          setCropping(false);
        }}
      >
        {footage}
      </CropView>
    );
  }
  const isFiledForThem = look.includes('finish');
  const words = lookWords(look);
  const wrong = problem ?? words?.line ?? null;
  return (
    <PostSendView
      title={index === undefined ? name : t('sendBatch.step', { index, total })}
      caption={`${name} ${climbLine(LEFT_HAND_FIRST, formatGrade, t)?.replaceAll(' ', '\u00a0')}`}
      videoKey="story"
      clipMs={clipMs}
      editor={editor}
      playback={playback}
      video={
        <VideoFrame aspect={aspect} crop={isCropped(edit, aspect) ? cropOf(edit, aspect) : null}>
          {footage}
        </VideoFrame>
      }
      stills={stills}
      notice={wrong === null ? null : { words: wrong, onPress: words?.isAboutLog ? noop : null }}
      onCrop={() => setCropping(true)}
      needsCrop={needsCrop}
      needsTrim={look.includes('long') && editor.edit.trim.startMs === opened.trim.startMs}
      isStripMarked={isStripMarked}
      menu={{
        onChangeLog: noop,
        onLeaveOut: index === undefined ? null : noop,
        onAttempt: isFiledForThem ? noop : null,
      }}
      isFiledForThem={isFiledForThem}
      isAnswered={false}
      leading={{ kind: index !== undefined && index > 1 ? 'back' : 'close', onPress: noop }}
      above={isAfterAttempt ? <LastAttempt hasFailed={false} onUndo={noop} /> : null}
      isBusy={false}
      canGoOn={canGoOn}
      onNext={() => (needsCrop ? setCropping(true) : undefined)}
    />
  );
}
