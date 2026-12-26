import { NarrowPhone } from '../../dev/stories/NarrowPhone';
import { StoryFootage } from '../../dev/stories/StoryFootage';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryPhotos } from '../../dev/stories/use-story-photos';
import type { VideoCrop } from '../../lib/video-compare/comparison';
import { AlwaysDark } from '../../providers/theme-provider';
import { CropView } from './CropView';

// Cropping a video to 9:16 (3.0): mock-ups to pick from. A spray wall photo stands in for the footage.

const noop = () => {};
const LANDSCAPE = 16 / 9;
const MIDDLE: VideoCrop = { x: 0.5, y: 0.5, zoom: 1 };
const CLOSER: VideoCrop = { x: 0.42, y: 0.55, zoom: 1.6 };

type CropProps = { showsRest?: boolean; aspect?: number; first?: VideoCrop };

function Crop({
  showsRest = false,
  aspect = LANDSCAPE,
  first = MIDDLE,
  onReady,
  onError,
}: CropProps & StoryRenderControls) {
  const photos = useStoryPhotos(onError);
  return photos ? (
    <CropView aspect={aspect} showsRest={showsRest} first={first} onCancel={noop} onDone={noop}>
      <StoryFootage photos={photos} shot={0} onDisplay={onReady} onError={onError} />
    </CropView>
  ) : null;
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
    a: crop('A: only what goes up'),
    b: crop('B: the rest of the video shows too', { showsRest: true }),
    zoomedA: crop('A: zoomed in', { first: CLOSER }),
    zoomedB: crop('B: zoomed in', { first: CLOSER, showsRest: true }),
    portraitB: crop('B: a 3:4 video', { aspect: 3 / 4, showsRest: true }),
    narrowA: crop('A at 375 points', {}, true),
    narrowB: crop('B at 375 points', { showsRest: true }, true),
  },
};
export default stories;
