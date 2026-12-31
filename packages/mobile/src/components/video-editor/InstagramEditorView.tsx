import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { useIsFocused } from 'expo-router';
import { cardOf, drawnLength, MOST_STICKERS, SHORTEST_MS, stickersOf, type VideoTrim } from '@boardsesh/video-edit';
import { useKeepAwakeWhile } from '../../hooks/use-keep-awake-while';
import { announceQueued } from '../../lib/announce-queued';
import { isLongTasksOn } from '../../lib/long-tasks/long-tasks-flag';
import { isTooLongForReels } from '../../lib/video-post/reel-plan';
import { spacing } from '../../theme/tokens';
import { ChromeIconButton } from '../ChromeIconButton';
import { PressableSurface } from '../PressableSurface';
import { ReadableColumn } from '../ReadableColumn';
import { SheetTopBar } from '../SheetTopBar';
import { storyColors } from '../story-player/story-palette';
import { CompareText } from '../video-compare/CompareText';
import { STRIP_HEIGHT } from '../video-compare/StripStills';
import type { EditPlayback } from '../video-post/edit-playback';
import { useSavedTrimNote } from '../video-post/use-saved-trim-note';
import { usePageTop } from '../video-post/use-page-top';
import type { VideoEditor } from '../video-post/use-video-edit';
import type { VideoPostTarget } from '../video-post/video-post-target';
import { EditorStage } from './EditorStage';
import { InstagramAddSheet } from './InstagramAddSheet';
import { InstagramRow } from './InstagramRow';
import type { StickerSightings } from './PlacedSticker';
import { ReelExportPage } from './ReelExportPage';
import { useStickerClimb } from './sticker-climb';
import { TextEntry } from './TextEntry';
import { useEditorTools } from './use-editor-tools';

/** What goes on between Share and Instagram. */
export type SharingState = {
  isSharing: boolean;
  waitingForPreview?: boolean;
  /** How far the copy is, once that takes longer than a moment. Cancel stops it. */
  percent: number | null;
  /** The copy is there, and the page shows that before Instagram opens. */
  isMade?: boolean;
  /** Why it can't go from this phone, or not like this. */
  problem: string | null;
  /** Something to know before Share, or what went wrong with the last one. */
  note: string | null;
};
const NOT_SHARING: SharingState = { isSharing: false, percent: null, problem: null, note: null };

export type InstagramEditorViewProps = {
  target: VideoPostTarget;
  position?: string;
  savedTrim?: VideoTrim;
  checkFinishBeforePost?: boolean;
  onSkip?: () => void;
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
  /** In place of a video that isn't there yet, or never will be. */
  notice?: ReactNode;
  sharing?: SharingState;
  onTrimCrop: () => void;
  onShare: () => void;
  /** Also Android's Back. */
  onCancel: () => void;
  /** For a story: how it opens. */
  opensOn?: { chosen?: string; isAdding?: boolean };
  onSheetPresented?: () => void;
} & StickerSightings;

/** The copy for Instagram. It opens ready to share, and everything on it is changed on the video itself. */
export function InstagramEditorView({
  target,
  position,
  savedTrim,
  checkFinishBeforePost,
  onSkip,
  aspect,
  editor,
  playback,
  canOpen,
  tries,
  video,
  notice,
  sharing = NOT_SHARING,
  onTrimCrop,
  onShare,
  onCancel,
  opensOn,
  onSheetPresented,
  onStickerShown,
  onStickerFailed,
}: InstagramEditorViewProps) {
  const { t } = useTranslation('video');
  const progress = [position, checkFinishBeforePost && t('bulk.checkFinish')].filter(Boolean).join(' · ');
  const { bottom } = useSafeAreaInsets();
  const paddingTop = usePageTop();
  const climb = useStickerClimb(target);
  const tools = useEditorTools({ editor, playback, tries, opensOn });
  const [isAdding, setAdding] = useState(opensOn?.isAdding ?? false);
  /** The keyboard waits until the sheet is gone. */
  const isTextNext = useRef(false);
  const { edit, canUndo } = editor;
  const { chosen, words, stopWriting } = tools;
  const stickers = stickersOf(edit);
  const attempts = stickers.find((sticker) => sticker.kind === 'attempts');
  const close = () => setAdding(false);
  const isWriting = words !== null;
  const goBack = useCallback(() => {
    if (isWriting) {
      stopWriting();
    } else {
      onCancel();
    }
  }, [isWriting, stopWriting, onCancel]);
  const isFocused = useIsFocused();
  useEffect(() => {
    if (!isFocused) {
      return;
    }
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      goBack();
      return true;
    });
    return () => back.remove();
  }, [isFocused, goBack]);

  const trouble = () => {
    const drawnMs = drawnLength(edit);
    if (isTooLongForReels(drawnMs)) {
      return cardOf(edit) ? t('post.tooLongWithBoard') : t('sent.tooLong');
    }
    return drawnMs < SHORTEST_MS ? t('sent.tooShort') : null;
  };
  const problem = trouble() ?? sharing.problem;
  const trimNote = useSavedTrimNote(savedTrim, edit.trim);
  const said = problem ?? sharing.note;
  const { isSharing, percent } = sharing;
  const hasPage = percent !== null && isLongTasksOn();
  const stage = (
    <EditorStage
      edit={edit}
      aspect={aspect}
      climb={climb}
      playhead={playback.playhead}
      isPlaying={playback.isPlaying}
      chosen={chosen?.id ?? null}
      actions={tools.stageActions}
      video={video}
      notice={notice}
      onPlay={playback.toggle}
      hasProgress={!hasPage}
      onStickerShown={onStickerShown}
      onStickerFailed={onStickerFailed}
    />
  );
  // From in here, so whatever they were doing is still there after a Cancel.
  if (hasPage) {
    return (
      <ReelExportPage percent={percent} isMade={sharing.isMade ?? false} onCancel={onCancel}>
        {stage}
      </ReelExportPage>
    );
  }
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
            canUndo && !isSharing ? (
              <ChromeIconButton icon="undo" role="action" onPress={tools.undo} accessibilityLabel={t('editor.undo')} />
            ) : null
          }
          trailing={{
            kind: 'send',
            label: t('yours.share'),
            prominent: true,
            loading: isSharing,
            disabled: problem !== null || sharing.waitingForPreview,
            onPress: onShare,
          }}
        />
        <ReadableColumn style={styles.column} pointerEvents={isSharing ? 'none' : 'auto'}>
          {progress ? (
            <View style={styles.progress}>
              <CompareText
                variant="footnote"
                color={storyColors.secondaryLabel}
                accessibilityLiveRegion="polite"
                style={styles.position}
              >
                {progress}
              </CompareText>
              {onSkip ? (
                <PressableSurface
                  accessibilityRole="button"
                  accessibilityLabel={t('bulk.skip')}
                  feedback="opacity"
                  style={styles.skip}
                  onPress={onSkip}
                >
                  <CompareText variant="subheadline" color={storyColors.label}>
                    {t('bulk.skip')}
                  </CompareText>
                </PressableSurface>
              ) : null}
            </View>
          ) : null}
          <View style={styles.stage}>{stage}</View>
          {trimNote ? (
            <CompareText
              variant="footnote"
              color={storyColors.label}
              accessibilityLiveRegion="polite"
              style={styles.said}
            >
              {trimNote}
            </CompareText>
          ) : null}
          {said ? (
            <CompareText
              variant="footnote"
              color={storyColors.label}
              accessibilityLiveRegion="polite"
              style={styles.said}
            >
              {said}
            </CompareText>
          ) : null}
          {percent === null ? (
            <InstagramRow
              edit={edit}
              tools={tools}
              canOpen={canOpen}
              onAdd={() => setAdding(true)}
              onTrimCrop={onTrimCrop}
            />
          ) : (
            <MakingRow percent={percent} />
          )}
        </ReadableColumn>
      </View>
      {words ? <TextEntry words={words} onCancel={stopWriting} onDone={tools.finishWriting} /> : null}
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

/** In place of the row, so the video keeps its size. The work stops when the phone locks, so the screen stays on. */
function MakingRow({ percent }: { percent: number }) {
  const { t } = useTranslation('video');
  useKeepAwakeWhile(true, 'reel');
  const spoken = t('sent.makingSpoken');
  useEffect(() => announceQueued(spoken), [spoken]);
  return (
    <View style={styles.making} testID="reel-making">
      <CompareText variant="subheadline" numeric color={storyColors.label} style={styles.said}>
        {t('sent.making', { percent })}
      </CompareText>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: storyColors.ground },
  column: { flex: 1, gap: spacing[1], paddingHorizontal: spacing[2] },
  progress: {
    flexDirection: 'row',
    gap: spacing[2],
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[2],
    minHeight: 44,
  },
  position: { flexShrink: 1 },
  skip: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  stage: { flex: 1, marginTop: spacing[1] },
  making: { height: STRIP_HEIGHT, justifyContent: 'center' },
  said: { textAlign: 'center' },
});
