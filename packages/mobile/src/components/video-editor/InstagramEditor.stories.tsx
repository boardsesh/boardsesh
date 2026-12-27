import { useCallback, useRef } from 'react';
import { useSharedValue } from 'react-native-reanimated';
import { defaultEdit, newSticker } from '@boardsesh/video-edit';
import { STORY_BOARD, STORY_CLIMBS } from '../../dev/fixtures/climbs';
import { NarrowPhone } from '../../dev/stories/NarrowPhone';
import { StoryFootage } from '../../dev/stories/StoryFootage';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryPhotos } from '../../dev/stories/use-story-photos';
import { AlwaysDark } from '../../providers/theme-provider';
import { useVideoEdit } from '../video-post/use-video-edit';
import { videoPostTarget } from '../video-post/video-post-target';
import { InstagramEditorView, type InstagramEditorViewProps } from './InstagramEditorView';

// The copy for Instagram (3.0): mock-ups. A spray wall photo stands in for the footage.

const noop = () => {};
const PORTRAIT = 9 / 16;
const CLIP_MS = 20_000;
const SOUND_OFF = { ...defaultEdit(CLIP_MS), muted: true };
const TARGET = videoPostTarget(
  { ...STORY_CLIMBS[0], name: 'Left Hand First', difficulty: '7a/V6' },
  { ...STORY_BOARD },
  false,
);
/** The sticker that was used last time. */
const STICKERS = [newSticker('board', { kind: 'board' })];

function Editor({ opensOn, onReady, onError }: StoryRenderControls & Pick<InstagramEditorViewProps, 'opensOn'>) {
  const photos = useStoryPhotos(onError);
  const editor = useVideoEdit(CLIP_MS, noop, STICKERS, SOUND_OFF);
  const playhead = useSharedValue(4_000);
  // The footage, the board, and the sheet where that is open.
  const waiting = useRef(opensOn?.isAdding ? 3 : 2);
  const isThere = useCallback(() => {
    waiting.current -= 1;
    if (waiting.current === 0) {
      onReady();
    }
  }, [onReady]);
  return photos ? (
    <InstagramEditorView
      target={TARGET}
      aspect={PORTRAIT}
      editor={editor}
      playback={{ isPlaying: false, canPlay: true, playhead, toggle: noop, look: noop, showCard: noop }}
      canOpen
      tries={6}
      video={<StoryFootage photos={photos} shot={1} onDisplay={isThere} onError={onError} />}
      opensOn={opensOn}
      onSheetPresented={isThere}
      onStickerShown={isThere}
      onStickerFailed={() => onError(new Error('A sticker was not drawn'))}
      onTrimCrop={noop}
      onShare={noop}
      onCancel={noop}
    />
  ) : null;
}

const editor = (name: string, opensOn?: InstagramEditorViewProps['opensOn'], isNarrow = false): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => (
    <AlwaysDark>
      {isNarrow ? (
        <NarrowPhone>
          <Editor {...controls} opensOn={opensOn} />
        </NarrowPhone>
      ) : (
        <Editor {...controls} opensOn={opensOn} />
      )}
    </AlwaysDark>
  ),
});

const stories: StoryModule = {
  title: 'Beta videos / Share to Instagram',
  stories: {
    opening: editor('Ready to share'),
    add: editor('Add', { isAdding: true }),
    chosen: editor('A sticker is chosen', { chosen: 'board' }),
    narrow: editor('Ready to share at 375 points', undefined, true),
    narrowChosen: editor('A sticker is chosen at 375 points', { chosen: 'board' }, true),
  },
};
export default stories;
