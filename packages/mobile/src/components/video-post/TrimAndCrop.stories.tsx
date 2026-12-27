import { useMemo } from 'react';
import { useSharedValue } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import {
  canCrop,
  defaultEdit,
  isFullScreenPortrait,
  layoutOf,
  mostZoomOf,
  type TrimHandle,
  type VideoEdit,
} from '@boardsesh/video-edit';
import { StoryFootage, storyStills } from '../../dev/stories/StoryFootage';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryPhotos } from '../../dev/stories/use-story-photos';
import { AlwaysDark } from '../../providers/theme-provider';
import { aspectOf } from '../video-compare/stage-layout';
import { TrimAndCrop } from './TrimAndCrop';
import { useVideoEdit } from './use-video-edit';

// What Trim and crop opens on a private video in the player (3.0). A spray wall photo stands in for the footage.

const noop = () => {};
const PORTRAIT = 9 / 16;
const CLIP_MS = 84_000;
const WHOLE = { ...defaultEdit(CLIP_MS), trim: { startMs: 9_000, endMs: 80_000 } };
const FILLED: VideoEdit = { ...WHOLE, layout: { fit: 'fill', focusX: 0.35, focusY: 0.5 } };
const SIDEWAYS = { width: 3840, height: 2160 };
const UPRIGHT = { width: 2160, height: 3840 };

type PageProps = StoryRenderControls & {
  clip: typeof SIDEWAYS;
  hasChanged?: boolean;
  opensOn?: TrimHandle;
  isFilled?: boolean;
};

function Page({ clip, hasChanged = false, opensOn, isFilled = false, onReady, onError }: PageProps) {
  const { t } = useTranslation('video');
  const photos = useStoryPhotos(onError);
  const editor = useVideoEdit(CLIP_MS, noop, undefined, isFilled ? FILLED : WHOLE, CLIP_MS);
  const playhead = useSharedValue(30_000);
  const aspect = aspectOf(clip);
  const stills = useMemo(() => storyStills(photos ?? [], 1, PORTRAIT), [photos]);
  return photos ? (
    <TrimAndCrop
      clipMs={CLIP_MS}
      longestMs={CLIP_MS}
      aspect={aspect}
      editor={editor}
      playback={{ isPlaying: false, canPlay: true, playhead, toggle: noop, look: noop, showCard: noop }}
      first={layoutOf(editor.edit, aspect)}
      mostZoom={mostZoomOf(clip)}
      canCrop={canCrop(clip)}
      hasBars={!isFullScreenPortrait(clip)}
      problem={hasChanged ? t('linked.changed') : null}
      video={<StoryFootage photos={photos} shot={1} onDisplay={onReady} onError={onError} />}
      stills={stills}
      opensOn={opensOn}
      onCancel={noop}
      onDone={noop}
    />
  ) : null;
}

const page = (name: string, props: Omit<PageProps, keyof StoryRenderControls>): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => (
    <AlwaysDark>
      <Page {...controls} {...props} />
    </AlwaysDark>
  ),
});

const stories: StoryModule = {
  title: 'Beta videos / Trim and crop a private video',
  stories: {
    upright: page('Filmed upright', { clip: UPRIGHT }),
    sideways: page('Filmed sideways, all of it shows', { clip: SIDEWAYS }),
    filled: page('Filmed sideways, filling the frame', { clip: SIDEWAYS, isFilled: true }),
    start: page('The start was touched', { clip: SIDEWAYS, opensOn: 'start' }),
    end: page('The end was touched', { clip: SIDEWAYS, opensOn: 'end' }),
    changed: page('It changed in their photos', { clip: UPRIGHT, hasChanged: true }),
  },
};
export default stories;
