import { useCallback, useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSharedValue } from 'react-native-reanimated';
import { PostHogMaskView } from 'posthog-react-native';
import type { Side } from '@boardsesh/video-compare';
import type { Comparison, ComparisonChange, CompareMode, VideoCrop } from '../../lib/video-compare/comparison';
import { SegmentedControl } from '../SegmentedControl';
import type { Opening } from './compare-deck';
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

type CompareTogetherProps = CompareBodyProps & {
  opening: Opening;
  /** This phone can't play both. */
  onFailed: () => void;
  /** The system took the videos away. Mount this again to go on from there. */
  onLost: (at: Opening) => void;
};

/** Both videos at once: side by side or as a ghost. */
export function CompareTogether({
  comparison,
  sources,
  names,
  opening,
  onChange,
  onFailed,
  onLost,
}: CompareTogetherProps) {
  const { t } = useTranslation('video');
  const { mode, moves, other, videos } = comparison;
  const { players, ghost, ...playback } = useSyncedPlayers(
    sources,
    { a: videos.a.seconds, b: videos.b.seconds },
    moves,
    opening,
  );
  const fade = useSharedValue(HALF);
  const { failed, lost, ready, view } = playback;
  useEffect(() => {
    if (failed) {
      onFailed();
    }
  }, [failed, onFailed]);
  useEffect(() => {
    if (lost) {
      onLost(lost);
    }
  }, [lost, onLost]);

  const modes = useMemo(
    () => [
      { key: 'split' as const, label: t('compare.split') },
      { key: 'ghost' as const, label: t('compare.ghost') },
    ],
    [t],
  );
  const chooseMode = useCallback((next: CompareMode) => onChange({ mode: next }), [onChange]);
  const crop = useCallback(
    (side: Side, next: VideoCrop) => onChange({ videos: { [side]: { ...videos[side], crop: next } } }),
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
      {/* Session recordings copy the screen, and masking images leaves videos in the picture. */}
      <PostHogMaskView style={styles.stage}>
        <CompareStage
          mode={mode}
          players={players}
          videos={videos}
          names={names}
          ghost={ghost}
          fade={fade}
          onCrop={crop}
        />
        {ready ? null : <CompareNotice failed={failed} loading={t('compare.loading')} />}
      </PostHogMaskView>
      <CompareNames
        mode={mode}
        names={names}
        waiting={view.waiting}
        fade={fade}
        fadeLabel={other.kind === 'climber' ? t('compare.fadeYours') : t('compare.fade', { name: names.a })}
      />
      <CompareControls {...playback} />
    </>
  );
}

const styles = StyleSheet.create({ stage: { flex: 1 } });
