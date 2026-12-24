import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { CENTRED_CROP } from '../../lib/video-compare/comparison';
import { spacing } from '../../theme/tokens';
import { SegmentedControl } from '../SegmentedControl';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { CompareControls } from './CompareControls';
import { CompareNotice } from './CompareNotice';
import type { CompareBodyProps } from './CompareTogether';
import { CompareVideo } from './CompareVideo';
import { compareStyles } from './compare-styles';
import { aspectOf } from './stage-layout';
import { useOnePlayer } from './use-one-player';
import { useStageSize } from './use-stage-size';

const ignore = () => {};

/** For phones that can't play two videos at once: one climber, and a switch to the other at the same move. */
export function CompareAlone({ comparison, sources, names }: Omit<CompareBodyProps, 'onChange'>) {
  const { t } = useTranslation('video');
  const { moves, videos } = comparison;
  const { player, side, show, ...playback } = useOnePlayer(
    sources,
    { a: videos.a.seconds, b: videos.b.seconds },
    moves,
  );
  const { stage, measure } = useStageSize();
  const frame = useMemo(() => (stage ? { left: 0, top: 0, ...stage } : null), [stage]);
  const climbers = useMemo(
    () => [
      { key: 'a' as const, label: names.a },
      { key: 'b' as const, label: names.b },
    ],
    [names],
  );
  return (
    <>
      <View style={compareStyles.choice}>
        <SegmentedControl
          options={climbers}
          selectedKey={side}
          onSelect={show}
          accessibilityLabel={t('compare.climber')}
        />
      </View>
      <View style={styles.stage} onLayout={measure}>
        {frame ? (
          <CompareVideo
            player={player}
            frame={frame}
            aspect={aspectOf(videos[side])}
            flipped={videos[side].flipped}
            fills={false}
            crop={CENTRED_CROP}
            onCrop={ignore}
            accessibilityLabel={names[side]}
          />
        ) : null}
        {playback.ready ? null : <CompareNotice failed={playback.failed} />}
      </View>
      <View style={styles.why}>
        <Text variant="footnote" color={storyColors.secondaryLabel}>
          {t('compare.oneAtATime')}
        </Text>
      </View>
      <CompareControls {...playback} />
    </>
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, overflow: 'hidden' },
  why: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing[4] },
});
