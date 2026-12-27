import { coverTime, type VideoEdit } from '@boardsesh/video-edit';
import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BackHandler, ScrollView, StyleSheet, View } from 'react-native';
import { useUnsavedSheetGuard } from '../../hooks/use-unsaved-sheet-guard';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { AlwaysDark } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { OutcomeButtons } from './OutcomeButtons';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { storyColors } from '../story-player/story-palette';
import { PlainVideo } from '../video-compare/PlainVideo';
import { EditStrip } from '../video-post/EditStrip';
import { PlayerStills } from '../video-post/PlayerStills';
import { PostVideo, VideoNotice } from '../video-post/PostVideo';
import { StripNudges, useControlNames } from '../video-post/StripNudges';
import { usePostPreview, type PostPreview } from '../video-post/use-post-preview';
import { useVideoEdit } from '../video-post/use-video-edit';

export type Viewing = { attempt: Attempt; uri: string };
type Props = Viewing & { archive: Archive; onClose: () => void; onSaved: (attempt: Attempt) => void };

export function WatchAttempt({ attempt, uri, archive, onClose, onSaved }: Props) {
  const { t } = useTranslation('video');
  const { t: session } = useTranslation('session');
  const [tool, setTool] = useState<'trim' | 'cover'>('trim');
  const [outcome, setOutcome] = useState(attempt.outcome);
  const [failed, setFailed] = useState<string>();
  const [saving, setSaving] = useState(false);
  const names = useControlNames();
  const focused = useIsFocused();
  const { durationMs: clipMs, width, height } = attempt;
  const aspect = width / height;
  // A private video starts with its whole duration. The hosted editor starts with the last minute.
  const [original] = useState<VideoEdit>(() => ({
    version: 1,
    trim: { startMs: attempt.startMs, endMs: attempt.endMs },
    coverAtMs: attempt.coverMs,
    muted: true,
    layers: [],
  }));
  const show = useRef<PostPreview['showAt']>(() => {});
  const editor = useVideoEdit(
    clipMs,
    useCallback((atMs, done) => show.current(atMs, done), []),
    undefined,
    original,
    clipMs,
  );
  const { player, isReady, isPlaying, hasFailed, toggle, showAt, playhead, pause } = usePostPreview(
    uri,
    clipMs,
    editor.read,
    true,
  );
  show.current = showAt;
  const dirty = editor.isEdited || outcome !== attempt.outcome;
  const { requestClose } = useUnsavedSheetGuard({ visible: true, dirty, busy: saving, onClose });
  useEffect(() => {
    if (!focused) {
      pause();
      return;
    }
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      void requestClose();
      return true;
    });
    return () => back.remove();
  }, [focused, requestClose, pause]);

  const save = async () => {
    if (saving || !archive.current()) {
      return;
    }
    pause();
    setSaving(true);
    setFailed(undefined);
    try {
      // The trim and the cover were picked on this video. After an edit in their photos they say nothing.
      if (attempt.link && !(await archive.links.isSame(attempt))) {
        setFailed(t('linked.changed'));
        return;
      }
      const edit = editor.read();
      const patch = { ...edit.trim, outcome, coverMs: coverTime(edit) };
      await archive.update(attempt.id, patch);
      if (archive.current()) {
        onSaved({ ...attempt, ...patch });
      }
    } catch {
      setFailed(t('attempts.changeFailed'));
    } finally {
      setSaving(false);
    }
  };
  return (
    <AlwaysDark>
      <View style={styles.stage}>
        <SheetTopBar
          title={attempt.climbName || session('detail.unknownClimb')}
          leading={{ kind: 'back', onPress: requestClose, disabled: saving }}
          trailing={
            dirty
              ? { kind: 'confirm', label: t('attempts.save'), onPress: save, loading: saving, prominent: true }
              : undefined
          }
        />
        <PostVideo
          aspect={aspect}
          canPlay={isReady}
          onToggle={toggle}
          notice={<VideoNotice isReady={isReady} hasFailed={hasFailed} />}
        >
          <PlainVideo player={player} />
        </PostVideo>
        <ScrollView style={styles.actions} contentContainerStyle={styles.controls} alwaysBounceVertical={false}>
          {failed ? (
            <Text variant="body" accessibilityRole="alert">
              {failed}
            </Text>
          ) : null}
          <View style={styles.row}>
            <Button title={isPlaying ? t('compare.pause') : t('compare.play')} onPress={toggle} disabled={!isReady} />
            <Button
              title={t('post.trim')}
              variant={tool === 'trim' ? 'tonal' : 'text'}
              onPress={() => setTool('trim')}
            />
            <Button
              title={t('post.cover')}
              variant={tool === 'cover' ? 'tonal' : 'text'}
              onPress={() => {
                setTool('cover');
                showAt(coverTime(editor.read()), true);
              }}
            />
          </View>
          <OutcomeButtons outcome={outcome} disabled={saving} onMark={setOutcome} />
          <View style={styles.strip}>
            <EditStrip
              clipMs={clipMs}
              editor={editor}
              playhead={playhead}
              tool={tool}
              onLook={showAt}
              names={names}
              stills={(stripWidth) => (
                <PlayerStills
                  player={player}
                  isReady={isReady}
                  seconds={clipMs / 1000}
                  aspect={aspect}
                  width={stripWidth}
                />
              )}
            />
          </View>
          <StripNudges tool={tool} editor={editor} />
          <Text variant="footnote" color={storyColors.secondaryLabel}>
            {t('attempts.original')}
          </Text>
        </ScrollView>
      </View>
    </AlwaysDark>
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, gap: spacing[3], padding: spacing[3], backgroundColor: storyColors.ground },
  actions: { flexGrow: 0, maxHeight: '48%' },
  controls: { gap: spacing[2], paddingVertical: spacing[1] },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: spacing[2] },
  strip: { flexDirection: 'row', alignItems: 'center' },
});
