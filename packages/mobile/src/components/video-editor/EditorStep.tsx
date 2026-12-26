import { useCallback, useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { BackHandler, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { useIsFocused } from 'expo-router';
import { cardOf, drawnLength, isSameEdit, LONGEST_MS, SHORTEST_MS, trimLength } from '@boardsesh/video-edit';
import { useUnsavedSheetGuard } from '../../hooks/use-unsaved-sheet-guard';
import { isOnlyForInstagram, type EditorTab } from '../../lib/video-edit/editor-tabs';
import { isTooLongForReels } from '../../lib/video-post/reel-plan';
import { spacing } from '../../theme/tokens';
import { ReadableColumn } from '../ReadableColumn';
import { SheetTopBar } from '../SheetTopBar';
import { storyColors } from '../story-player/story-palette';
import { CompareText } from '../video-compare/CompareText';
import { COMPARE_TEXT_SCALE } from '../video-compare/compare-styles';
import { formatClock } from '../video-compare/format-clock';
import { STRIP_HEIGHT } from '../video-compare/StripStills';
import type { EditPlayback } from '../video-post/EditPanel';
import { EditStrip } from '../video-post/EditStrip';
import { PostVideo } from '../video-post/PostVideo';
import { StripNudges, useControlNames } from '../video-post/StripNudges';
import type { VideoEditor } from '../video-post/use-video-edit';
import { usePageTop } from '../video-post/use-page-top';
import type { VideoPostTarget } from '../video-post/video-post-target';
import { EditorStage } from './EditorStage';
import { EditorTabBar } from './EditorTabBar';
import { EditorTransport } from './EditorTransport';
import { LayoutPanel } from './LayoutPanel';
import type { StickerSightings } from './PlacedSticker';
import { useStickerClimb } from './sticker-climb';
import { StickersPanel } from './StickersPanel';
import { TextEntry } from './TextEntry';
import { TextPanel } from './TextPanel';
import { useEditorTools } from './use-editor-tools';

/** The note under the panel always takes two lines, whatever it says, so nothing above it moves. */
const NOTE_LINES = 2;
const NOTE_LINE = 18;

export type EditorStepProps = {
  target: VideoPostTarget;
  clipMs: number;
  /** Width over height of the clip. */
  aspect: number;
  editor: VideoEditor;
  playback: EditPlayback;
  /** At least one. */
  tabs: readonly EditorTab[];
  /** This build can draw on a video. Without it the video shows the way Boardsesh gets it. */
  canDraw: boolean;
  /** It can also put the board before the video. */
  canOpen: boolean;
  /** What the logbook says they sent it in, or null. */
  tries: number | null;
  /** The video, filling whatever it is put in, and its stills for the strip. */
  video: ReactNode;
  stills: (width: number) => ReactNode;
  /** For an editor that ends in something else than Done. */
  heading?: Pick<ComponentProps<typeof SheetTopBar>, 'title' | 'trailing'>;
  /** Back to Post. The edit is kept, or as it was before. */
  onDone: () => void;
  opensOn?: Parameters<typeof useEditorTools>[0]['opensOn'];
} & StickerSightings;

/** Editing a picked video: trim, stickers, text, layout and cover, a tab for each. */
export function EditorStep({
  target,
  clipMs,
  aspect,
  editor,
  playback,
  tabs,
  canDraw,
  canOpen,
  tries,
  video,
  stills,
  heading,
  onDone,
  opensOn,
  onStickerShown,
  onStickerFailed,
}: EditorStepProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const climb = useStickerClimb(target);
  const insets = useSafeAreaInsets();
  const paddingTop = usePageTop();
  const names = useControlNames();
  const noteScale = Math.min(useWindowDimensions().fontScale, COMPARE_TEXT_SCALE);
  const tools = useEditorTools({ editor, playback, aspect, tabs, tries, opensOn });
  const { tab, openTab, chosen, words, stopWriting } = tools;
  const { edit, read, restore } = editor;

  const [before] = useState(read);
  const putBack = useCallback(() => restore(before), [restore, before]);
  const { requestClose } = useUnsavedSheetGuard({
    visible: true,
    dirty: !isSameEdit(edit, before),
    onClose: onDone,
    onDiscard: putBack,
    question: { title: t('editor.discard'), confirm: t('editor.discardConfirm') },
  });
  const isFocused = useIsFocused();
  const isWriting = words !== null;
  useEffect(() => {
    if (!isFocused) {
      return;
    }
    // Android's Back is the same as Cancel, of whichever of the two is open.
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (isWriting) {
        stopWriting();
      } else {
        void requestClose();
      }
      return true;
    });
    return () => back.remove();
  }, [isFocused, isWriting, stopWriting, requestClose]);

  const strip = (tool: 'trim' | 'cover') => (
    <>
      <View style={styles.strip}>
        <EditStrip
          clipMs={clipMs}
          tool={tool}
          editor={editor}
          playhead={playback.playhead}
          onLook={playback.look}
          names={names}
          stills={stills}
        />
      </View>
      <StripNudges tool={tool} editor={editor} />
    </>
  );
  const panel = {
    trim: () => strip('trim'),
    stickers: () => (
      <StickersPanel edit={edit} tools={tools} hasBoard={climb.board !== null} tries={tries} canOpen={canOpen} />
    ),
    text: () => <TextPanel edit={edit} tools={tools} />,
    layout: () => <LayoutPanel edit={edit} read={read} aspect={aspect} tools={tools} />,
    cover: () => strip('cover'),
  }[tab];
  const note = () => {
    if (tab === 'cover') {
      return t('post.coverNote');
    }
    const drawnMs = drawnLength(edit);
    // On Trim too: that is where it can be made to fit.
    if (cardOf(edit) && isTooLongForReels(drawnMs)) {
      return t('post.tooLongWithBoard');
    }
    if (isOnlyForInstagram(tab)) {
      // Only a clip that was this short to begin with. The handles stop before that.
      return drawnMs < SHORTEST_MS ? t('editor.tooShort') : t('editor.onlyInstagram');
    }
    const length = { kept: formatClock(trimLength(edit) / 1000), whole: formatClock(clipMs / 1000) };
    return clipMs > LONGEST_MS ? `${t('post.length', length)} · ${t('post.long')}` : t('post.length', length);
  };
  const touch = tab === 'stickers' || tab === 'text' ? 'stickers' : 'play';
  return (
    <View style={styles.page}>
      <View
        style={[styles.page, { paddingTop, paddingBottom: Math.max(insets.bottom, spacing[2]) }]}
        // While words are written over it. iOS goes by what the page on top says.
        importantForAccessibility={isWriting ? 'no-hide-descendants' : 'auto'}
      >
        <SheetTopBar
          title={t('editor.title')}
          leading={{ kind: 'cancel', onPress: requestClose }}
          trailing={{ kind: 'confirm', label: common('actions.done'), prominent: true, onPress: onDone }}
          {...heading}
        />
        <ReadableColumn style={styles.column}>
          <View style={styles.stage}>
            {canDraw ? (
              <EditorStage
                edit={edit}
                aspect={aspect}
                climb={climb}
                playhead={playback.playhead}
                isPlaying={playback.isPlaying}
                chosen={chosen?.id ?? null}
                touch={tab === 'layout' ? 'layout' : touch}
                isPlain={!isOnlyForInstagram(tab)}
                actions={tools.stageActions}
                video={video}
                onStickerShown={onStickerShown}
                onStickerFailed={onStickerFailed}
              />
            ) : (
              <PostVideo aspect={aspect} canPlay={playback.canPlay} onToggle={playback.toggle}>
                {video}
              </PostVideo>
            )}
          </View>
          <EditorTransport
            editor={editor}
            playback={playback}
            cardMs={tools.cardMs}
            onUndo={tools.undo}
            onRedo={tools.redo}
          />
          <View style={styles.panel}>{panel()}</View>
          <View style={[styles.note, { height: NOTE_LINES * NOTE_LINE * noteScale }]} testID="editor-note">
            <CompareText
              variant="footnote"
              color={storyColors.secondaryLabel}
              numberOfLines={NOTE_LINES}
              adjustsFontSizeToFit
            >
              {note()}
            </CompareText>
          </View>
          {tabs.length > 1 ? <EditorTabBar tabs={tabs} tab={tab} onOpen={openTab} /> : null}
        </ReadableColumn>
      </View>
      {words ? <TextEntry words={words} onCancel={stopWriting} onDone={tools.finishWriting} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: storyColors.ground },
  column: { flex: 1, gap: spacing[1], paddingHorizontal: spacing[4] },
  // Whatever the rest leaves, and the rest is the same on every tab.
  stage: { flex: 1, marginTop: spacing[1] },
  panel: { height: 2 * STRIP_HEIGHT },
  strip: { height: STRIP_HEIGHT, flexDirection: 'row' },
  // Two lines fill it, and the open tab below is a filled shape.
  note: { justifyContent: 'center', marginBottom: spacing[2] },
});
