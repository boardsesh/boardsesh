import { useMemo, useState } from 'react';
import { useSharedValue } from 'react-native-reanimated';
import {
  cropOf,
  defaultEdit,
  isCropped,
  layoutOf,
  mostZoomOf,
  withCropFor,
  withLayout,
  type CropTools,
  type VideoLayout,
} from '@boardsesh/video-edit';
import { ON_A_LOG, postTarget } from '../../dev/fixtures/post-form';
import { NAMED_BOARD } from '../../dev/fixtures/videos';
import { NarrowPhone } from '../../dev/stories/NarrowPhone';
import { StoryFootage, storyStills } from '../../dev/stories/StoryFootage';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryPhotos } from '../../dev/stories/use-story-photos';
import { AlwaysDark } from '../../providers/theme-provider';
import { CropView } from './CropView';
import { PostForm } from './PostForm';
import { useVideoEdit } from './use-video-edit';
import { VideoFrame } from './VideoFrame';

// Cropping a video to 9:16, and Post with the crop that was picked. A spray wall photo stands in for the footage.
// Crop, Done and Cancel work here the way they do on the real screen.

const noop = () => {};
const CLIP_MS = 24_000;
const ON_KILTER = postTarget('kilter', 'Left Hand First');
const SIDEWAYS = { width: 1920, height: 1080 };
const SIDEWAYS_4K = { width: 3840, height: 2160 };
const TOOLS: CropTools = { canCrop: true, canZoom: true };
/** A phone build from before the zoom. */
const NO_ZOOM: CropTools = { canCrop: true, canZoom: false };
const LEFT: VideoLayout = { fit: 'fill', focusX: 0.2, focusY: 0.5 };
const CLOSER: VideoLayout = { fit: 'fill', focusX: 0.42, focusY: 0.6, zoom: 1.6 };

type CropProps = {
  clip?: { width: number; height: number };
  layout?: VideoLayout;
  tools?: CropTools;
  /** Post, where Crop leads back to. */
  isDone?: boolean;
};

function Crop({
  clip = SIDEWAYS,
  layout,
  tools = TOOLS,
  isDone = false,
  onReady,
  onError,
}: CropProps & StoryRenderControls) {
  const photos = useStoryPhotos(onError);
  const [opened] = useState(() => withCropFor({ ...defaultEdit(CLIP_MS), ...(layout && { layout }) }, clip, tools));
  const editor = useVideoEdit(CLIP_MS, noop, undefined, opened);
  const playhead = useSharedValue(0);
  const [isCropping, setCropping] = useState(!isDone);
  const stills = useMemo(() => storyStills(photos ?? [], 0, 9 / 16), [photos]);
  if (!photos) {
    return null;
  }
  const { edit, change } = editor;
  const aspect = clip.width / clip.height;
  const footage = <StoryFootage photos={photos} shot={0} onDisplay={onReady} onError={onError} />;
  if (isCropping) {
    return (
      <CropView
        aspect={aspect}
        first={cropOf(edit, aspect)}
        mostZoom={mostZoomOf(clip, tools)}
        onCancel={() => setCropping(false)}
        onDone={(crop) => {
          change((now) => withLayout(now, aspect, { ...crop, fit: layoutOf(now, aspect).fit }), 'crop');
          setCropping(false);
        }}
      >
        {footage}
      </CropView>
    );
  }
  return (
    <PostForm
      target={ON_KILTER}
      audience="everyone"
      log={ON_A_LOG}
      board={{ board: NAMED_BOARD, boardName: 'kilter', onPress: noop }}
      clipMs={CLIP_MS}
      editor={editor}
      playback={{ isPlaying: false, canPlay: true, playhead, toggle: noop, look: noop, showCard: noop }}
      reel={{ state: 'ready', plan: { cut: true, extra: 'none', fit: 'ok' }, hasStickers: false }}
      video={
        <VideoFrame aspect={aspect} crop={isCropped(edit, aspect) ? cropOf(edit, aspect) : null}>
          {footage}
        </VideoFrame>
      }
      stills={stills}
      isPosting={false}
      making={null}
      problem={null}
      onCancel={noop}
      onEdit={noop}
      onCrop={() => setCropping(true)}
      onPost={noop}
    />
  );
}

const crop = (name: string, props: CropProps = {}, isNarrow = false): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => (
    <AlwaysDark>
      {isNarrow ? (
        <NarrowPhone>
          <Crop {...controls} {...props} />
        </NarrowPhone>
      ) : (
        <Crop {...controls} {...props} />
      )}
    </AlwaysDark>
  ),
});

const stories: StoryModule = {
  title: 'Beta videos / Crop',
  stories: {
    landscape: crop('A landscape video'),
    zoomed: crop('Zoomed in on a 4K video', { clip: SIDEWAYS_4K, layout: CLOSER }),
    portrait: crop('A 3:4 video', { clip: { width: 1512, height: 2016 } }),
    square: crop('A square video', { clip: { width: 2160, height: 2160 } }),
    upright: crop('An upright video, zoomed in', { clip: { width: 1080, height: 1920 }, layout: CLOSER }),
    noZoom: crop('On a build that can’t zoom', { tools: NO_ZOOM }),
    narrow: crop('At 375 points', {}, true),
    posting: crop('Post, with the crop', { layout: LEFT, isDone: true }),
    postingZoomed: crop('Post, zoomed in', { clip: SIDEWAYS_4K, layout: CLOSER, isDone: true }),
  },
};
export default stories;
