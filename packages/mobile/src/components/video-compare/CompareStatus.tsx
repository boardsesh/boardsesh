import { memo, useCallback, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { cameraMoved, type LinedUpMove } from '@boardsesh/video-compare';
import { announceQueued } from '../../lib/announce-queued';
import type { CompareMode } from '../../lib/video-compare/comparison';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { TextAction } from '../TextAction';
import { COMPARE_TEXT_SCALE } from './compare-styles';
import { CompareText } from './CompareText';

type CompareStatusProps = {
  mode: CompareMode;
  moves: readonly LinedUpMove[];
  /** The other climber's video is mirrored, and every ghost with it. */
  mirrored: boolean;
  /** The lined-up move the videos are stopped on. */
  dot: number | null;
  ready: boolean;
  onLineUp: () => void;
  onMoves: (moves: LinedUpMove[]) => void;
};

/** How well the videos are lined up, and the way to line up more. */
export const CompareStatus = memo(function CompareStatus({
  mode,
  moves,
  mirrored,
  dot,
  ready,
  onLineUp,
  onMoves,
}: CompareStatusProps) {
  const { t } = useTranslation('video');
  // Kept with what it left behind: any other change to the moves makes Undo wrong. A flip
  // too, and after the only move is gone there is nothing in the list to see that by.
  const [removed, setRemoved] = useState<{ before: LinedUpMove[]; left: LinedUpMove[]; mirrored: boolean } | null>(
    null,
  );
  const remove = useCallback(() => {
    const left = moves.filter((_, index) => index !== dot);
    setRemoved({ before: [...moves], left, mirrored });
    onMoves(left);
    // Android reads the live region below.
    if (Platform.OS === 'ios') {
      announceQueued(t('lineUp.removed'));
    }
  }, [moves, mirrored, dot, onMoves, t]);
  const undo = useCallback(() => {
    if (removed) {
      onMoves(removed.before);
      setRemoved(null);
    }
  }, [removed, onMoves]);

  const untouched =
    removed?.mirrored === mirrored &&
    removed.left.length === moves.length &&
    moves.every((move, index) => move === removed.left[index]);
  const canUndo = untouched && dot === null;
  const status = () => {
    if (canUndo) {
      return t('lineUp.removed');
    }
    if (dot !== null) {
      return t('lineUp.onMove', { number: dot + 1, total: moves.length });
    }
    return moves.length === 0 ? t('lineUp.atStart') : t('lineUp.onMoves', { count: moves.length });
  };
  return (
    <View>
      <View style={styles.row}>
        <View style={styles.status} accessibilityLiveRegion="polite">
          <CompareText variant="footnote" color={storyColors.secondaryLabel}>
            {status()}
          </CompareText>
        </View>
        {ready ? (
          <View style={styles.actions}>
            {canUndo ? (
              <TextAction maxFontSizeMultiplier={COMPARE_TEXT_SCALE} label={t('lineUp.undo')} onPress={undo} />
            ) : null}
            {dot === null ? null : (
              <TextAction maxFontSizeMultiplier={COMPARE_TEXT_SCALE} label={t('lineUp.remove')} onPress={remove} />
            )}
            <TextAction
              maxFontSizeMultiplier={COMPARE_TEXT_SCALE}
              label={dot === null ? t('lineUp.start') : t('lineUp.change')}
              onPress={onLineUp}
            />
          </View>
        ) : null}
      </View>
      {/* On a line of its own. Beside the buttons it wraps differently on every move, and the videos resize with it. */}
      {mode === 'ghost' && cameraMoved(moves) ? (
        <CompareText variant="footnote" color={storyColors.secondaryLabel} style={styles.camera}>
          {t('lineUp.cameraMoved')}
        </CompareText>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[4],
    paddingHorizontal: spacing[4],
  },
  status: { flexShrink: 1 },
  // Up into the room under the words above it.
  camera: { marginTop: -spacing[2], paddingHorizontal: spacing[4] },
  // One under the other at the largest text sizes.
  actions: { flexShrink: 0, maxWidth: '60%', flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing[6] },
});
