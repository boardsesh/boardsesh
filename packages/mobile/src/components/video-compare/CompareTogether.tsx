import { useCallback, useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSharedValue } from 'react-native-reanimated';
import type { Side } from '@boardsesh/video-compare';
import type { Comparison, ComparisonChange, CompareMode, VideoCrop } from '../../lib/video-compare/comparison';
import { SegmentedControl } from '../SegmentedControl';
import { CompareControls } from './CompareControls';
import { CompareNames } from './CompareNames';
import { CompareNotice } from './CompareNotice';
import { CompareStage } from './CompareStage';
import { compareStyles } from './compare-styles';
import { useSyncedPlayers } from './use-synced-players';

const HALF = 0.5;

export type CompareBodyProps = {
  comparison: Comparison;
  /** Where each video is on this phone now. */
  sources: Record<Side, string>;
  names: Record<Side, string>;
  onChange: (change: ComparisonChange) => void;
};

/** Both videos at once: side by side or as a ghost. */
export function CompareTogether({
  comparison,
  sources,
  names,
  onChange,
  onFailed,
}: CompareBodyProps & { onFailed: () => void }) {
  const { t } = useTranslation('video');
  const { mode, moves, videos } = comparison;
  const { players, ghost, ...playback } = useSyncedPlayers(
    sources,
    { a: videos.a.seconds, b: videos.b.seconds },
    moves,
  );
  const fade = useSharedValue(HALF);
  const { failed, ready, view } = playback;
  useEffect(() => {
    if (failed) {
      onFailed();
    }
  }, [failed, onFailed]);

  const modes = useMemo(
    () => [
      { key: 'split' as const, label: t('compare.split') },
      { key: 'ghost' as const, label: t('compare.ghost') },
    ],
    [t],
  );
  const chooseMode = useCallback((next: CompareMode) => onChange({ mode: next }), [onChange]);
  const crop = useCallback(
    (side: Side, next: VideoCrop) => onChange({ videos: { ...videos, [side]: { ...videos[side], crop: next } } }),
    [onChange, videos],
  );

  return (
    <>
      <View style={compareStyles.choice}>
        <SegmentedControl
          options={modes}
          selectedKey={mode}
          onSelect={chooseMode}
          accessibilityLabel={t('compare.layout')}
        />
      </View>
      <View style={styles.stage}>
        <CompareStage
          mode={mode}
          players={players}
          videos={videos}
          names={names}
          ghost={ghost}
          fade={fade}
          onCrop={crop}
        />
        {ready ? null : <CompareNotice failed={failed} />}
      </View>
      <CompareNames mode={mode} names={names} waiting={view.waiting} fade={fade} />
      <CompareControls {...playback} />
    </>
  );
}

const styles = StyleSheet.create({ stage: { flex: 1 } });
