import { useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { cardOf, drawnLength, MOST_STICKERS, SHORTEST_MS, stickersOf } from '@boardsesh/video-edit';
import type { EditorTab } from '../../lib/video-edit/editor-tabs';
import { isTooLongForReels } from '../../lib/video-post/reel-plan';
import { spacing } from '../../theme/tokens';
import { ChromeIconButton } from '../ChromeIconButton';
import { ReadableColumn } from '../ReadableColumn';
import { SheetTopBar } from '../SheetTopBar';
import { storyColors } from '../story-player/story-palette';
import { CompareText } from '../video-compare/CompareText';
import type { EditPlayback } from '../video-post/EditPanel';
import { usePageTop } from '../video-post/use-page-top';
import type { VideoEditor } from '../video-post/use-video-edit';
import type { VideoPostTarget } from '../video-post/video-post-target';
import { EditorStage } from './EditorStage';
import { InstagramAddSheet } from './InstagramAddSheet';
import { InstagramRow } from './InstagramRow';
import type { StickerSightings } from './PlacedSticker';
import { useStickerClimb } from './sticker-climb';
import { TextEntry } from './TextEntry';
import { useEditorTools } from './use-editor-tools';

/** The tools go by tabs. This page has only one thing to do, so it never leaves this one. */
const ONLY_STICKERS: readonly EditorTab[] = ['stickers'];

export type InstagramEditorViewProps = {
  target: VideoPostTarget;
  /** Width over height of the clip. */
  aspect: number;
  /** It starts with the trim and the crop from Post, and with the sticker that was used last. */
  editor: VideoEditor;
  playback: EditPlayback;
  /** This build can put the board before the video. */
  canOpen: boolean;
  /** What the logbook says they sent it in, or null. */
  tries: number | null;
  /** The video, filling whatever it is put in. */
  video: ReactNode;
  onTrimCrop: () => void;
  onShare: () => void;
  onCancel: () => void;
  /** For a story: how it opens. */
  opensOn?: { chosen?: string; isAdding?: boolean };
  onSheetPresented?: () => void;
} & StickerSightings;

/** The copy for Instagram. It opens ready to share, and everything on it is changed on the video itself. */
export function InstagramEditorView({
  target,
  aspect,
  editor,
  playback,
  canOpen,
  tries,
  video,
  onTrimCrop,
  onShare,
  onCancel,
  opensOn,
  onSheetPresented,
  onStickerShown,
  onStickerFailed,
}: InstagramEditorViewProps) {
  const { t } = useTranslation('video');
  const { bottom } = useSafeAreaInsets();
  const paddingTop = usePageTop();
  const climb = useStickerClimb(target);
  const tools = useEditorTools({
    editor,
    playback,
    aspect,
    tabs: ONLY_STICKERS,
    tries,
    opensOn: opensOn && { tab: 'stickers', chosen: opensOn.chosen },
  });
  const [isAdding, setAdding] = useState(opensOn?.isAdding ?? false);
  /** The keyboard waits until the sheet is gone. */
  const isTextNext = useRef(false);
  const { edit, canUndo } = editor;
  const { chosen, words } = tools;
  const stickers = stickersOf(edit);
  const attempts = stickers.find((sticker) => sticker.kind === 'attempts');
  const close = () => setAdding(false);

  const trouble = () => {
    const drawnMs = drawnLength(edit);
    if (isTooLongForReels(drawnMs)) {
      return cardOf(edit) ? t('post.tooLongWithBoard') : t('sent.tooLong');
    }
    return drawnMs < SHORTEST_MS ? t('sent.tooShort') : null;
  };
  const problem = trouble();
  return (
    <View style={styles.page}>
      <View
        style={[styles.page, { paddingTop, paddingBottom: Math.max(bottom, spacing[2]) }]}
        // While words are written over it. iOS goes by what the page on top says.
        importantForAccessibility={words ? 'no-hide-descendants' : 'auto'}
      >
        <SheetTopBar
          title="Instagram"
          leading={{ kind: 'cancel', onPress: onCancel }}
          trailingAccessory={
            canUndo ? (
              <ChromeIconButton icon="undo" role="action" onPress={tools.undo} accessibilityLabel={t('editor.undo')} />
            ) : null
          }
          trailing={{
            kind: 'send',
            label: t('yours.share'),
            prominent: true,
            disabled: problem !== null,
            onPress: onShare,
          }}
        />
        <ReadableColumn style={styles.column}>
          <View style={styles.stage}>
            <EditorStage
              edit={edit}
              aspect={aspect}
              climb={climb}
              playhead={playback.playhead}
              isPlaying={playback.isPlaying}
              chosen={chosen?.id ?? null}
              touch="stickers"
              isPlain={false}
              actions={tools.stageActions}
              video={video}
              onPlay={playback.toggle}
              onStickerShown={onStickerShown}
              onStickerFailed={onStickerFailed}
            />
          </View>
          {problem ? (
            <CompareText
              variant="footnote"
              color={storyColors.label}
              accessibilityLiveRegion="polite"
              style={styles.problem}
            >
              {problem}
            </CompareText>
          ) : null}
          <InstagramRow
            edit={edit}
            tools={tools}
            canOpen={canOpen}
            onAdd={() => setAdding(true)}
            onTrimCrop={onTrimCrop}
          />
        </ReadableColumn>
      </View>
      {words ? <TextEntry words={words} onCancel={tools.stopWriting} onDone={tools.finishWriting} /> : null}
      <InstagramAddSheet
        visible={isAdding}
        hasBoard={climb.board !== null}
        tries={attempts?.content.tries ?? tries}
        isOn={(kind) => stickers.some((sticker) => sticker.kind === kind)}
        isFull={edit.layers.length >= MOST_STICKERS}
        onText={() => {
          isTextNext.current = true;
          close();
        }}
        onPick={(kind) => {
          tools.pick(kind);
          close();
        }}
        onEmoji={(emoji) => {
          tools.addEmoji(emoji);
          close();
        }}
        onClose={close}
        onFullyDismissed={() => {
          if (isTextNext.current) {
            isTextNext.current = false;
            tools.write();
          }
        }}
        onPresented={onSheetPresented}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: storyColors.ground },
  column: { flex: 1, gap: spacing[1], paddingHorizontal: spacing[2] },
  stage: { flex: 1, marginTop: spacing[1] },
  problem: { textAlign: 'center' },
});
