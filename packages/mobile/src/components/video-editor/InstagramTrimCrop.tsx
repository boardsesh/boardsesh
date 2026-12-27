import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { BackHandler } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useIsFocused } from 'expo-router';
import type { VideoLayout } from '@boardsesh/video-edit';
import { useUnsavedSheetGuard } from '../../hooks/use-unsaved-sheet-guard';
import { hapticSelection } from '../../lib/haptics';
import { SwitchRow } from '../SwitchRow';
import { CropView } from '../video-post/CropView';
import type { EditPlayback } from '../video-post/edit-playback';
import { SoundButton, TrimTools } from '../video-post/TrimTools';
import type { VideoEditor } from '../video-post/use-video-edit';

export type InstagramTrimCropProps = {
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
  /** Whether all of the clip leaves room around it. One in the shape of the frame always fills it. */
  hasBars: boolean;
  /** The video, filling whatever it is put in, and its stills for the strip. */
  video: ReactNode;
  notice?: ReactNode;
  stills: (width: number) => ReactNode;
  onCancel: () => void;
  onDone: (layout: VideoLayout) => void;
};

/** The length, the sound and the shape of the copy for Instagram, on one page. */
export function InstagramTrimCrop({
  clipMs,
  aspect,
  editor,
  playback,
  first,
  mostZoom,
  canCrop,
  hasBars,
  video,
  notice,
  stills,
  onCancel,
  onDone,
}: InstagramTrimCropProps) {
  const { t } = useTranslation('video');
  const [showsAll, setShowsAll] = useState(first.fit === 'fit');
  const [isMoved, setMoved] = useState(false);
  const markMoved = useCallback(() => setMoved(true), []);
  const { requestClose } = useUnsavedSheetGuard({
    visible: true,
    dirty: editor.canUndo || isMoved || showsAll !== (first.fit === 'fit'),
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
      onMoved={markMoved}
      tools={
        <>
          <TrimTools clipMs={clipMs} editor={editor} playback={playback} stills={stills}>
            <SoundButton editor={editor} />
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
