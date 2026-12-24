import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { coverTime, type EditControl } from '@boardsesh/video-edit';
import { NudgePair } from './NudgePair';
import type { StripTool } from './strip-grab';
import type { VideoEditor } from './use-video-edit';

/** The names of what can be dragged on the strip. */
export function useControlNames(): Record<EditControl, string> {
  const { t } = useTranslation('video');
  return useMemo(() => ({ start: t('post.start'), end: t('post.end'), cover: t('post.cover') }), [t]);
}

/** Small steps for whatever is on the strip, under it. */
export function StripNudges({ tool, editor }: { tool: StripTool; editor: VideoEditor }) {
  const names = useControlNames();
  const { edit, nudge } = editor;
  return (
    <View style={styles.nudges}>
      {tool === 'trim' ? (
        <>
          <NudgePair control="start" name={names.start} atMs={edit.trim.startMs} onNudge={nudge} />
          <NudgePair control="end" name={names.end} atMs={edit.trim.endMs} onNudge={nudge} />
        </>
      ) : (
        <NudgePair control="cover" name={names.cover} atMs={coverTime(edit)} onNudge={nudge} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({ nudges: { flexDirection: 'row', justifyContent: 'space-around' } });
