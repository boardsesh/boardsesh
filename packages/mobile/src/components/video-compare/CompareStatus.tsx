import { memo, useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { cameraMoved, type LinedUpMove } from '@boardsesh/video-compare';
import type { CompareMode } from '../../lib/video-compare/comparison';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { TextAction } from '../TextAction';

type CompareStatusProps = {
  mode: CompareMode;
  moves: readonly LinedUpMove[];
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
  dot,
  ready,
  onLineUp,
  onMoves,
}: CompareStatusProps) {
  const { t } = useTranslation('video');
  // Kept with what it left behind: any other change to the moves makes Undo wrong.
  const [removed, setRemoved] = useState<{ before: LinedUpMove[]; left: number } | null>(null);
  const remove = useCallback(() => {
    setRemoved({ before: [...moves], left: moves.length - 1 });
    onMoves(moves.filter((_, index) => index !== dot));
  }, [moves, dot, onMoves]);
  const undo = useCallback(() => {
    if (removed) {
      onMoves(removed.before);
      setRemoved(null);
    }
  }, [removed, onMoves]);

  const canUndo = removed?.left === moves.length && dot === null;
  const status = () => {
    if (canUndo) {
      return t('lineUp.removed');
    }
    if (dot !== null) {
      return t('lineUp.onMove', { number: dot + 1, total: moves.length });
    }
    return moves.length === 0 ? t('lineUp.atStart') : t('lineUp.onMoves', { count: moves.length });
  };
  const betweenMoves = dot === null && !canUndo;
  const ghostDrifts = mode === 'ghost' && cameraMoved(moves);
  return (
    <View style={styles.row}>
      <View style={styles.status} accessibilityLiveRegion="polite">
        <Text variant="footnote" color={storyColors.secondaryLabel}>
          {status()}
        </Text>
        {betweenMoves && ghostDrifts ? (
          <Text variant="footnote" color={storyColors.secondaryLabel}>
            {t('lineUp.cameraMoved')}
          </Text>
        ) : null}
      </View>
      {ready ? (
        <View style={styles.actions}>
          {canUndo ? <TextAction label={t('lineUp.undo')} onPress={undo} /> : null}
          {dot === null ? null : <TextAction label={t('lineUp.remove')} onPress={remove} />}
          <TextAction label={dot === null ? t('lineUp.start') : t('lineUp.change')} onPress={onLineUp} />
        </View>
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
  actions: { flexDirection: 'row', gap: spacing[6] },
});
