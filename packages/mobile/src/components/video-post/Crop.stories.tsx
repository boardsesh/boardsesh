import type { CropTools, VideoLayout } from '@boardsesh/video-edit';
import { NarrowPhone } from '../../dev/stories/NarrowPhone';
import { PostScene, type PostSceneProps } from '../../dev/stories/PostScene';
import type { ComponentStory, StoryModule } from '../../dev/stories/types';
import { AlwaysDark } from '../../providers/theme-provider';

// Cropping a video to 9:16, and Post with the crop that was picked. A spray wall photo stands in for the footage.
// Crop, Done and Cancel work here the way they do on the real screen.

const SIDEWAYS = { width: 1920, height: 1080 };
const SIDEWAYS_4K = { width: 3840, height: 2160 };
/** A phone build from before the zoom. */
const NO_ZOOM: CropTools = { canCrop: true, canZoom: false };
const LEFT: VideoLayout = { fit: 'fill', focusX: 0.2, focusY: 0.5 };
const CLOSER: VideoLayout = { fit: 'fill', focusX: 0.42, focusY: 0.6, zoom: 1.6 };

const crop = (name: string, props: PostSceneProps = {}, isNarrow = false): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => {
    const scene = <PostScene {...controls} clip={SIDEWAYS} clipMs={24_000} startsInCrop {...props} />;
    return <AlwaysDark>{isNarrow ? <NarrowPhone>{scene}</NarrowPhone> : scene}</AlwaysDark>;
  },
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
    posting: crop('Post, with the crop', { layout: LEFT, startsInCrop: false }),
    postingZoomed: crop('Post, zoomed in', { clip: SIDEWAYS_4K, layout: CLOSER, startsInCrop: false }),
  },
};
export default stories;
