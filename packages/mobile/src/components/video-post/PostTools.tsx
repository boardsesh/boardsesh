import { useCallback, useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { hapticSelection } from '../../lib/haptics';
import { borderRadius, spacing } from '../../theme/tokens';
import { AppMenu } from '../AppMenu';
import { ChromeIconButton } from '../ChromeIconButton';
import { storyColors } from '../story-player/story-palette';
import type { EditPlayback } from './edit-playback';
import { EditStrip } from './EditStrip';
import { useControlNames } from './use-control-names';
import { useTrimTouch } from './use-trim-touch';
import type { VideoEditor } from './use-video-edit';

/** What there is behind the ⋯. A row that isn't there has nothing to do on this video. */
export type PostMenu = {
  onChangeLog: (() => void) | null;
  /** Out of what is posted now. The video stays where it is. */
  onLeaveOut: (() => void) | null;
  /** For a send that was filed for them and wasn't one. */
  onAttempt: (() => void) | null;
};

type PostToolsProps = {
  clipMs: number;
  editor: VideoEditor;
  playback: EditPlayback;
  stills: (width: number) => ReactNode;
  /** Null when there is nothing to crop: an upright video without the pixels for a zoom. */
  onCrop: (() => void) | null;
  /** It can't go on without one. */
  needsCrop: boolean;
  /** They tried to go on with a video that is too long, so this is where to look. */
  isStripMarked: boolean;
  menu: PostMenu;
  /** What the ⋯ is about, so that a menu left open never acts on the next video. */
  menuKey: string;
};

/** The one row of tools on a video that is about to be posted: crop, trim, sound and the rest. */
export function PostTools({
  clipMs,
  editor,
  playback,
  stills,
  onCrop,
  needsCrop,
  isStripMarked,
  menu,
  menuKey,
}: PostToolsProps) {
  const { t } = useTranslation('video');
  const names = useControlNames();
  const touch = useTrimTouch(playback.isPlaying);
  const { edit, move, toggleSound } = editor;
  const { hold, touch: pick } = touch;
  const moveHeld = useCallback<VideoEditor['move']>(
    (control, toMs, isDone) => {
      (isDone ? pick : hold)(control);
      move(control, toMs, isDone);
    },
    [move, pick, hold],
  );
  const watched = useMemo<VideoEditor>(() => ({ ...editor, move: moveHeld }), [editor, moveHeld]);
  const changeSound = useCallback(() => {
    hapticSelection();
    toggleSound();
  }, [toggleSound]);
  const { onChangeLog, onLeaveOut, onAttempt } = menu;
  const rows = useMemo(
    () => [
      ...(onAttempt ? [{ label: t('sendBatch.wasAttempt'), systemIcon: 'arrow.uturn.backward', run: onAttempt }] : []),
      ...(onChangeLog ? [{ label: t('log.change'), systemIcon: 'book', run: onChangeLog }] : []),
      ...(onLeaveOut ? [{ label: t('yours.leaveOut'), systemIcon: 'minus.circle', run: onLeaveOut }] : []),
    ],
    [t, onAttempt, onChangeLog, onLeaveOut],
  );
  const actions = useMemo(() => rows.map(({ label, systemIcon }) => ({ label, systemIcon })), [rows]);
  return (
    <View style={styles.row}>
      {onCrop ? (
        <View>
          <ChromeIconButton
            icon="crop"
            role="action"
            onPress={onCrop}
            accessibilityLabel={needsCrop ? t('crop.needed') : t('crop.title')}
            testID="post-crop"
          />
          {needsCrop ? <View style={styles.dot} testID="post-crop-dot" /> : null}
        </View>
      ) : null}
      <View style={[styles.strip, isStripMarked && styles.marked]} testID="post-trim">
        <EditStrip
          clipMs={clipMs}
          editor={watched}
          playhead={playback.playhead}
          onLook={playback.look}
          touch={touch}
          names={names}
          stills={stills}
        />
      </View>
      <ChromeIconButton
        icon={edit.muted ? 'sound.off' : 'sound.on'}
        role="action"
        checked={!edit.muted}
        onPress={changeSound}
        accessibilityLabel={t('post.sound')}
        testID="post-sound"
      />
      {rows.length > 0 ? (
        <AppMenu
          iconName="more"
          accessibilityLabel={t('check.options')}
          menuKey={menuKey}
          actions={actions}
          onSelectIndex={(index) => rows[index]?.run()}
        />
      ) : null}
    </View>
  );
}

const DOT = 9;

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  // As wide with and without the outline, so nothing moves when it comes.
  strip: { flex: 1, padding: 2, borderWidth: 2, borderColor: 'transparent', borderRadius: borderRadius.md },
  marked: { borderColor: storyColors.accent },
  dot: {
    position: 'absolute',
    top: 6,
    end: 6,
    width: DOT,
    height: DOT,
    borderRadius: DOT / 2,
    backgroundColor: storyColors.accent,
    pointerEvents: 'none',
  },
});
