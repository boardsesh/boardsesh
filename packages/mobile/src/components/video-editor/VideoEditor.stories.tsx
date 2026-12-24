import { useCallback, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { newSticker, type NewSticker, type Sticker } from '@boardsesh/video-edit';
import { STORY_BOARD, STORY_CLIMBS } from '../../dev/fixtures/climbs';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { EDITOR_TABS, shownTabs, type EditorTab } from '../../lib/video-edit/editor-tabs';
import { AlwaysDark } from '../../providers/theme-provider';
import { useVideoEdit } from '../video-post/use-video-edit';
import { videoPostTarget } from '../video-post/video-post-target';
import { EditorStep, type EditorStepProps } from './EditorStep';

// The editor (#9080). Flat colours stand in for the footage: one for the wall, one for the mat.

const PORTRAIT = 9 / 16;
const LANDSCAPE = 16 / 9;
const CLIP_MS = 24_000;
const noop = () => {};

const ON_KILTER = videoPostTarget({ ...STORY_CLIMBS[0], name: 'Left Hand First' }, { ...STORY_BOARD }, false);

const styles = StyleSheet.create({
  wall: { width: '100%', height: '100%', backgroundColor: '#4A6A73', justifyContent: 'flex-end' },
  mat: { height: '18%', backgroundColor: '#2F4048' },
});
const footage = (
  <View style={styles.wall}>
    <View style={styles.mat} />
  </View>
);
const flat = () => <View style={styles.wall} />;

const BOARD = newSticker('board', { kind: 'board' });
const made = (id: string, sticker: NewSticker, place: Partial<Sticker['content']['place']> = {}): Sticker => {
  const fresh = newSticker(id, sticker);
  return {
    ...fresh,
    content: { ...fresh.content, show: 'whole', place: { ...fresh.content.place, ...place } },
  } as Sticker;
};
const SENT = made('sent', { kind: 'attempts', tries: 6 });
const WORDS = made(
  'words',
  { kind: 'text', text: 'Left foot stays on', look: 'violet' },
  { x: 0.6, y: 0.18, turn: -6, scale: 0.9 },
);

type EditorStoryProps = StoryRenderControls & {
  tab: EditorTab;
  on?: readonly Sticker[];
  opensOn?: Omit<NonNullable<EditorStepProps['opensOn']>, 'tab'>;
  aspect?: number;
  canDraw?: boolean;
};

function EditorStory({
  tab,
  on = [BOARD],
  opensOn,
  aspect = PORTRAIT,
  canDraw = true,
  onReady,
  onError,
}: EditorStoryProps) {
  const editor = useVideoEdit(CLIP_MS, noop, canDraw ? on : []);
  const playhead = useSharedValue(4_000);
  // The board draws itself, so the picture waits for every sticker there is.
  const waiting = useRef(on.length);
  const onStickerShown = useCallback(() => {
    waiting.current -= 1;
    if (waiting.current === 0) {
      onReady();
    }
  }, [onReady]);
  const onStickerFailed = useCallback(() => onError(new Error('The board on the sticker was not drawn')), [onError]);
  return (
    <AlwaysDark>
      <EditorStep
        target={ON_KILTER}
        clipMs={CLIP_MS}
        aspect={aspect}
        editor={editor}
        playback={{ isPlaying: false, canPlay: true, playhead, toggle: noop, look: noop }}
        tabs={shownTabs(EDITOR_TABS.defaults, canDraw)}
        canDraw={canDraw}
        tries={6}
        video={footage}
        stills={flat}
        onDone={noop}
        opensOn={{ tab, ...opensOn }}
        onStickerShown={onStickerShown}
        onStickerFailed={onStickerFailed}
      />
    </AlwaysDark>
  );
}

const stories: StoryModule = {
  title: 'Beta videos / Edit a video',
  stories: {
    trim: {
      name: 'Trim',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <EditorStory {...controls} tab="trim" />,
    },
    stickers: {
      name: 'Stickers: what there is to pick',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <EditorStory {...controls} tab="stickers" />,
    },
    chosen: {
      name: 'Stickers: the board, picked',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <EditorStory {...controls} tab="stickers" opensOn={{ chosen: 'board' }} />,
    },
    adjust: {
      name: 'Stickers: moving, sizing and turning with buttons',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <EditorStory {...controls} tab="stickers" opensOn={{ chosen: 'board', row: 'adjust' }} />,
    },
    several: {
      name: 'Two stickers and words',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => (
        <EditorStory {...controls} tab="text" on={[SENT, WORDS, BOARD]} opensOn={{ chosen: 'words' }} />
      ),
    },
    tries: {
      name: 'Stickers: how many tries',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => (
        <EditorStory {...controls} tab="stickers" on={[SENT, BOARD]} opensOn={{ chosen: 'sent', row: 'tries' }} />
      ),
    },
    text: {
      name: 'Text',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <EditorStory {...controls} tab="text" />,
    },
    writing: {
      name: 'Text: writing',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <EditorStory {...controls} tab="text" opensOn={{ isWriting: true }} />,
    },
    layout: {
      name: 'Layout',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <EditorStory {...controls} tab="layout" aspect={3 / 4} />,
    },
    landscape: {
      name: 'Layout: a landscape video, all of it',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <EditorStory {...controls} tab="layout" aspect={LANDSCAPE} />,
    },
    // No stickers here: the cover is a frame of the plain video.
    cover: {
      name: 'Cover',
      layout: 'fullscreen',
      render: (controls) => <EditorStory {...controls} tab="cover" />,
    },
    olderApp: {
      name: 'An app from before the stickers',
      layout: 'fullscreen',
      render: (controls) => <EditorStory {...controls} tab="trim" canDraw={false} />,
    },
  },
};
export default stories;
