import { useCallback, useMemo, useRef } from 'react';
import { useSharedValue } from 'react-native-reanimated';
import { defaultEdit, newSticker, type Sticker } from '@boardsesh/video-edit';
import { STORY_BOARD, STORY_CLIMBS } from '../../dev/fixtures/climbs';
import { StoryFootage, storyStills } from '../../dev/stories/StoryFootage';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryPhotos } from '../../dev/stories/use-story-photos';
import type { EditorTab } from '../../lib/video-edit/editor-tabs';
import { AlwaysDark } from '../../providers/theme-provider';
import { useVideoEdit } from '../video-post/use-video-edit';
import { videoPostTarget } from '../video-post/video-post-target';
import { InstagramEditorView } from './InstagramEditorView';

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

const placed = (sticker: Sticker, place: Partial<Sticker['content']['place']>): Sticker =>
  ({
    ...sticker,
    content: { ...sticker.content, show: 'whole', place: { ...sticker.content.place, ...place } },
  }) as Sticker;
const STICKERS = [
  newSticker('board', { kind: 'board' }),
  placed(newSticker('words', { kind: 'text', text: 'Left foot stays on', look: 'violet' }), {
    x: 0.55,
    y: 0.1,
    turn: -6,
    scale: 0.9,
  }),
];

function Editor({ tab, onReady, onError }: StoryRenderControls & { tab: EditorTab }) {
  const photos = useStoryPhotos(onError);
  const editor = useVideoEdit(CLIP_MS, noop, STICKERS, SOUND_OFF);
  const playhead = useSharedValue(4_000);
  const stills = useMemo(() => storyStills(photos ?? [], 1), [photos]);
  // The footage and every sticker. Trim draws none of them.
  const waiting = useRef(tab === 'trim' ? 1 : STICKERS.length + 1);
  const isThere = useCallback(() => {
    waiting.current -= 1;
    if (waiting.current === 0) {
      onReady();
    }
  }, [onReady]);
  return photos ? (
    <InstagramEditorView
      target={TARGET}
      clipMs={CLIP_MS}
      aspect={PORTRAIT}
      editor={editor}
      playback={{ isPlaying: false, canPlay: true, playhead, toggle: noop, look: noop, showCard: noop }}
      canDraw
      canOpen
      tries={6}
      video={<StoryFootage photos={photos} shot={1} onDisplay={isThere} onError={onError} />}
      stills={stills}
      opensOn={{ tab }}
      onStickerShown={isThere}
      onStickerFailed={() => onError(new Error('A sticker was not drawn'))}
      onShare={noop}
      onLeave={noop}
    />
  ) : null;
}

const editor = (name: string, tab: EditorTab): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => (
    <AlwaysDark>
      <Editor {...controls} tab={tab} />
    </AlwaysDark>
  ),
});

const stories: StoryModule = {
  title: 'Beta videos / Share to Instagram',
  stories: {
    stickers: editor('Stickers', 'stickers'),
    text: editor('Text', 'text'),
    layout: editor('Layout', 'layout'),
    trim: editor('Trim', 'trim'),
  },
};
export default stories;
