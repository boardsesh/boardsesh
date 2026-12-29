import { useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useSharedValue } from 'react-native-reanimated';
import { cropOf, defaultEdit, mostZoomOf, newSticker } from '@boardsesh/video-edit';
import { STORY_BOARD, STORY_CLIMBS } from '../../dev/fixtures/climbs';
import { NarrowPhone } from '../../dev/stories/NarrowPhone';
import { StoryFootage, storyStills } from '../../dev/stories/StoryFootage';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryPhotos } from '../../dev/stories/use-story-photos';
import { AlwaysDark } from '../../providers/theme-provider';
import { TrimAndCrop } from '../video-post/TrimAndCrop';
import { useVideoEdit } from '../video-post/use-video-edit';
import { videoPostTarget } from '../video-post/video-post-target';
import { InstagramAfter } from './InstagramAfter';
import { InstagramEditorView, type InstagramEditorViewProps } from './InstagramEditorView';

// The copy for Instagram (3.0). A spray wall photo stands in for the footage.

const noop = () => {};
const PORTRAIT = 9 / 16;
const CLIP_MS = 20_000;
const SOUND_OFF = defaultEdit(CLIP_MS);
const TARGET = videoPostTarget(
  { ...STORY_CLIMBS[0], name: 'Left Hand First', difficulty: '7a/V6' },
  { ...STORY_BOARD },
  false,
);
/** The sticker that was used last time. */
const STICKERS = [newSticker('board', { kind: 'board' })];

const MAKING = { isSharing: true, percent: 42, problem: null, note: null };

type EditorProps = StoryRenderControls &
  Pick<InstagramEditorViewProps, 'opensOn' | 'sharing'> & {
    savedClip?: { lengthMs: number; startMs?: number };
  };

function Editor({ opensOn, sharing, onReady, onError, savedClip }: EditorProps) {
  const { t } = useTranslation('video');
  const photos = useStoryPhotos(onError);
  const clipMs = savedClip?.lengthMs ?? CLIP_MS;
  const edit = defaultEdit(clipMs);
  if (savedClip?.startMs !== undefined) {
    edit.trim = { startMs: savedClip.startMs, endMs: savedClip.startMs + 60_000 };
  }
  const editor = useVideoEdit(clipMs, noop, STICKERS, edit);
  const playhead = useSharedValue(edit.trim.startMs + 4_000);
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
      position={savedClip ? t('pager.position', { number: 2, total: 3 }) : undefined}
      savedTrim={savedClip ? { startMs: 0, endMs: clipMs } : undefined}
      checkFinishBeforePost={!!savedClip}
      onSkip={savedClip ? noop : undefined}
      aspect={PORTRAIT}
      editor={editor}
      playback={{ isPlaying: false, canPlay: true, playhead, toggle: noop, look: noop, showCard: noop }}
      canOpen
      tries={6}
      video={<StoryFootage photos={photos} shot={1} onDisplay={isThere} onError={onError} />}
      opensOn={opensOn}
      sharing={sharing}
      onSheetPresented={isThere}
      onStickerShown={isThere}
      onStickerFailed={() => onError(new Error('A sticker was not drawn'))}
      onTrimCrop={noop}
      onShare={noop}
      onCancel={noop}
    />
  ) : null;
}

const SIDEWAYS = { width: 1920, height: 1080 };

function TrimCrop({ onReady, onError }: StoryRenderControls) {
  const photos = useStoryPhotos(onError);
  const editor = useVideoEdit(CLIP_MS, noop, STICKERS, SOUND_OFF);
  const playhead = useSharedValue(4_000);
  const aspect = SIDEWAYS.width / SIDEWAYS.height;
  const stills = useMemo(() => storyStills(photos ?? [], 1, PORTRAIT), [photos]);
  return photos ? (
    <TrimAndCrop
      clipMs={CLIP_MS}
      aspect={aspect}
      editor={editor}
      playback={{ isPlaying: false, canPlay: true, playhead, toggle: noop, look: noop, showCard: noop }}
      first={cropOf(editor.edit, aspect)}
      mostZoom={mostZoomOf(SIDEWAYS)}
      canCrop
      isForInstagram
      hasBars
      video={<StoryFootage photos={photos} shot={1} onDisplay={onReady} onError={onError} />}
      stills={stills}
      onCancel={noop}
      onDone={noop}
    />
  ) : null;
}

const page = (name: string, render: ComponentStory['render'], waits = true): ComponentStory => ({
  name,
  layout: 'fullscreen',
  ...(waits && { readiness: 'explicit' as const }),
  render: (controls) => <AlwaysDark>{render(controls)}</AlwaysDark>,
});
const after = (isPosted: boolean) => (
  <InstagramAfter
    target={TARGET}
    isPosted={isPosted}
    reel={{ share: noop, isSharing: false, making: null, failure: null, photos: { state: 'ready', save: noop } }}
    problem={null}
    onClose={noop}
  />
);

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
    checkFinish: page('Check a saved send before sharing', (controls) => (
      <Editor {...controls} savedClip={{ lengthMs: 72_000 }} />
    )),
    narrowTrim: page('Both ends trimmed at 375 points', (controls) => (
      <NarrowPhone>
        <Editor {...controls} savedClip={{ lengthMs: 272_000, startMs: 86_100 }} />
      </NarrowPhone>
    )),
    making: page('Making the copy', (controls) => <Editor {...controls} sharing={MAKING} />),
    add: editor('Add', { isAdding: true }),
    chosen: editor('A sticker is chosen', { chosen: 'board' }),
    narrow: editor('Ready to share at 375 points', undefined, true),
    narrowChosen: editor('A sticker is chosen at 375 points', { chosen: 'board' }, true),
    trimCrop: page('Trim and crop, filmed sideways', (controls) => <TrimCrop {...controls} />),
    after: page('Back from Instagram', () => after(true), false),
    afterPrivate: page('Back from Instagram, not on Boardsesh', () => after(false), false),
  },
};
export default stories;
