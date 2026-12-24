import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { Side } from '@boardsesh/video-compare';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { reportError } from '../../lib/error-reporting';
import type { Comparison, ComparisonChange } from '../../lib/video-compare/comparison';
import { deleteComparison, updateComparison } from '../../lib/video-compare/comparison-store';
import { useConfirm } from '../../providers/dialog-provider';
import { useToast } from '../../providers/toast-provider';
import { Button } from '../Button';
import { storyColors } from '../story-player/story-palette';
import { climbLine } from './climb-line';
import { ComparePage, ComparePageText } from './ComparePage';
import type { CompareMenuAction } from './CompareTopBar';
import { CompareView } from './CompareView';
import { useCompareTries } from './use-compare-tries';

export type OpenedComparison = {
  comparison: Comparison;
  /** Null once the phone has cleared either video. The moves are still here. */
  sources: Record<Side, string> | null;
};

type SavedCompareProps = OpenedComparison & {
  startLiningUp: boolean;
  onClose: () => void;
  onPicked: (id: string, lineUp: boolean) => void;
};

/** A comparison from this phone: keeps what the climber changes, swaps its videos or deletes it. */
export function SavedCompare({ comparison: first, sources, startLiningUp, onClose, onPicked }: SavedCompareProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { formatGrade } = useGradeFormat();
  const confirm = useConfirm();
  const { showToast } = useToast();
  const [comparison, setComparison] = useState(first);
  const change = useCallback(
    ({ videos, ...next }: ComparisonChange) =>
      setComparison((last) => ({ ...last, ...next, videos: { ...last.videos, ...videos } })),
    [],
  );
  useEffect(() => {
    if (comparison !== first) {
      // What is on screen stays right if this fails. Only the next visit starts from the older one.
      updateComparison(comparison).catch(() => {});
    }
  }, [comparison, first]);

  const { climb, other, moves } = comparison;
  const { picking, pick } = useCompareTries({
    climb,
    owner: comparison.owner,
    surface: 'compare',
    onReady: onPicked,
  });
  const remove = useCallback(async () => {
    const sure = await confirm({
      title: t('compare.deleteTitle'),
      message: t('compare.deleteBody'),
      confirmLabel: t('compare.deleteConfirm'),
      cancelLabel: common('actions.cancel'),
      destructive: true,
    });
    if (!sure) {
      return;
    }
    try {
      await deleteComparison(first);
      onClose();
    } catch (error) {
      reportError(error);
      showToast(t('compare.deleteFailed'), 'error');
    }
  }, [confirm, t, common, first, onClose, showToast]);
  const actions = useMemo<CompareMenuAction[]>(
    () => [
      {
        label: t('compare.pickOthers'),
        systemIcon: 'photo.on.rectangle',
        dividerBefore: true,
        onSelect: () => void pick(),
      },
      { label: t('compare.delete'), systemIcon: 'trash', destructive: true, onSelect: () => void remove() },
    ],
    [t, pick, remove],
  );

  const names = useMemo<Record<Side, string>>(
    () =>
      other.kind === 'climber'
        ? { a: t('compare.you'), b: other.name ?? t('compare.otherClimber') }
        : { a: t('compare.firstTry'), b: t('compare.secondTry') },
    [other, t],
  );
  const bar = { title: climb.name, subtitle: climbLine(climb, formatGrade, t), onClose };

  // The players let go of their videos here: the picker plays videos of its own.
  if (picking) {
    return (
      <ComparePage {...bar} menu={[]}>
        <ActivityIndicator color={storyColors.label} accessibilityLabel={t('offer.getting')} />
        <ComparePageText>{t('offer.getting')}</ComparePageText>
      </ComparePage>
    );
  }
  if (!sources) {
    return (
      <ComparePage {...bar} menu={actions}>
        <ComparePageText alert>{t('compare.missing')}</ComparePageText>
        {moves.length > 0 ? <ComparePageText>{t('compare.missingMoves')}</ComparePageText> : null}
        <Button title={t('compare.pickAgain')} onPress={() => void pick()} />
      </ComparePage>
    );
  }
  return (
    <CompareView
      {...bar}
      comparison={comparison}
      sources={sources}
      names={names}
      actions={actions}
      onChange={change}
      startLiningUp={startLiningUp && moves.length === 0}
    />
  );
}
