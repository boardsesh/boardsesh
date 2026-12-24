import { useEffect, useImperativeHandle, useMemo, type Ref } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { PostHogMaskView } from 'posthog-react-native';
import type { Side } from '@boardsesh/video-compare';
import { CENTRED_CROP, type Comparison } from '../../lib/video-compare/comparison';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { CompareText } from './CompareText';
import type { Opening } from './compare-deck';
import { CompareControls } from './CompareControls';
import { CompareNotice } from './CompareNotice';
import { CompareVideo } from './CompareVideo';
import { aspectOf } from './stage-layout';
import { useOnePlayer } from './use-one-player';
import { useStageSize } from './use-stage-size';

const ignore = () => {};

export type OneClimberHandle = { leave: () => Opening };

type OneClimberProps = {
  ref: Ref<OneClimberHandle>;
  comparison: Comparison;
  side: Side;
  source: string;
  name: string;
  opening: Opening;
  /** The system took the video away. Mount this again to go on from there. */
  onLost: (at: Opening) => void;
};

/** One climber's video with its own controls. Mounted anew for the other climber. */
export function OneClimber({ ref, comparison, side, source, name, opening, onLost }: OneClimberProps) {
  const { t } = useTranslation('video');
  const { moves, videos } = comparison;
  const { player, leave, ...playback } = useOnePlayer(
    side,
    source,
    { a: videos.a.seconds, b: videos.b.seconds },
    moves,
    opening,
  );
  const { ready, failed, lost } = playback;
  useImperativeHandle(ref, () => ({ leave }), [leave]);
  useEffect(() => {
    if (lost) {
      onLost(lost);
    }
  }, [lost, onLost]);
  const { stage, measure } = useStageSize();
  const frame = useMemo(() => (stage ? { left: 0, top: 0, ...stage } : null), [stage]);
  return (
    <>
      <PostHogMaskView style={styles.stage} onLayout={measure}>
        {frame ? (
          <CompareVideo
            player={player}
            frame={frame}
            aspect={aspectOf(videos[side])}
            flipped={videos[side].flipped}
            fills={false}
            crop={CENTRED_CROP}
            onCrop={ignore}
            accessibilityLabel={name}
          />
        ) : null}
        {ready && !failed ? null : <CompareNotice failed={failed} loading={t('compare.loadingOne')} />}
      </PostHogMaskView>
      <View style={styles.why}>
        <CompareText variant="footnote" color={storyColors.secondaryLabel}>
          {t('compare.oneAtATime')}
        </CompareText>
      </View>
      <CompareControls {...playback} />
    </>
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, overflow: 'hidden' },
  why: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing[4] },
});
