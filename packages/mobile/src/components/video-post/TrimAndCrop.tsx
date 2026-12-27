import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { BackHandler } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useIsFocused } from 'expo-router';
import type { VideoLayout } from '@boardsesh/video-edit';
import { useUnsavedSheetGuard } from '../../hooks/use-unsaved-sheet-guard';
import { hapticSelection } from '../../lib/haptics';
import { SwitchRow } from '../SwitchRow';
import { Text } from '../Text';
import { CropView } from './CropView';
import type { EditPlayback } from './edit-playback';
import { SoundButton, TrimTools } from './TrimTools';
import type { VideoEditor } from './use-video-edit';

export type TrimAndCropProps = {
  clipMs: number;
  aspect: number;
  /** Its trim and its sound. Nothing else of it matters here. */
  editor: VideoEditor;
  playback: EditPlayback;
  /** How the clip sits in the frame now. */
  first: VideoLayout;
  mostZoom: number;
  /** Whether part of the clip can be cut off. */
  canCrop: boolean;
  /** The most that can be kept, where that isn't what a post can have. */
  longestMs?: number;
  /** False where the video keeps its own sound, whatever is picked here. */
  hasSound?: boolean;
  /** Done is being saved. */
  isSaving?: boolean;
  /** Why it was not. */
  problem?: string | null;
  /** Whether all of the clip leaves room around it. One in the shape of the frame always fills it. */
  hasBars: boolean;
  /** The video, filling whatever it is put in, and its stills for the strip. */
  video: ReactNode;
  notice?: ReactNode;
  stills: (width: number) => ReactNode;
  onCancel: () => void;
  onDone: (layout: VideoLayout) => void;
};

/** Which part of a video is kept, and how much of its picture, on one page. */
export function TrimAndCrop({
  clipMs,
  aspect,
  editor,
  playback,
  first,
  mostZoom,
  canCrop,
  hasBars,
  longestMs,
  hasSound = true,
  isSaving = false,
  problem = null,
  video,
  notice,
  stills,
  onCancel,
  onDone,
}: TrimAndCropProps) {
  const { t } = useTranslation('video');
  const [showsAll, setShowsAll] = useState(first.fit === 'fit');
  const [isMoved, setMoved] = useState(false);
  const markMoved = useCallback(() => setMoved(true), []);
  const { requestClose } = useUnsavedSheetGuard({
    visible: true,
    dirty: editor.canUndo || isMoved || showsAll !== (first.fit === 'fit'),
    busy: isSaving,
    onClose: onCancel,
    question: { title: t('editor.discard'), confirm: t('editor.discardConfirm') },
  });
  const isFocused = useIsFocused();
  useEffect(() => {
    if (!isFocused) {
      return;
    }
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      void requestClose();
      return true;
    });
    return () => back.remove();
  }, [isFocused, requestClose]);
  return (
    <CropView
      title={t('yours.trimCrop')}
      aspect={aspect}
      first={first}
      mostZoom={mostZoom}
      canCrop={canCrop}
      showsAll={showsAll}
      notice={notice}
      isSaving={isSaving}
      onMoved={markMoved}
      tools={
        <>
          {problem ? (
            <Text variant="body" accessibilityRole="alert">
              {problem}
            </Text>
          ) : null}
          <TrimTools clipMs={clipMs} editor={editor} playback={playback} stills={stills} longestMs={longestMs}>
            {hasSound ? <SoundButton editor={editor} /> : null}
          </TrimTools>
          {hasBars ? (
            <SwitchRow
              label={t('yours.wholeClip')}
              value={showsAll}
              onValueChange={(next) => {
                hapticSelection();
                setShowsAll(next);
              }}
            />
          ) : null}
        </>
      }
      onCancel={requestClose}
      onDone={(layout) => onDone({ ...layout, fit: showsAll ? 'fit' : 'fill' })}
    >
      {video}
    </CropView>
  );
}
