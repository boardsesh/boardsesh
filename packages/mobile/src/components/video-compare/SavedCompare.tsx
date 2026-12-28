import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Side } from '@boardsesh/video-compare';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { captureAuthCredentialGeneration } from '../../lib/auth-store';
import { reportError } from '../../lib/error-reporting';
import type { Comparison, ComparisonChange } from '../../lib/video-compare/comparison';
import { deleteComparison, updateComparison } from '../../lib/video-compare/comparison-store';
import { useConfirm } from '../../providers/dialog-provider';
import { Button } from '../Button';
import { climbLine } from './climb-line';
import { CompareGetting, ComparePage, ComparePageText } from './ComparePage';
import type { CompareMenuAction } from './CompareTopBar';
import { CompareView } from './CompareView';
import { useCompareHosted } from './use-compare-hosted';
import { useCompareReelSheet } from './use-compare-reel-sheet';
import { useCompareTries } from './use-compare-tries';
import { usePickTheirs } from './use-pick-theirs';

export type OpenedComparison = {
  comparison: Comparison;
  /** Null once the phone has cleared either video. The moves are still here. */
  sources: Record<Side, string> | null;
};

type SavedCompareProps = OpenedComparison & {
  startLiningUp: boolean;
  onClose: () => void;
  onPicked: (id: string, lineUp: boolean) => void;
  /** What to do about a video in the climber's photos that didn't open. */
  stuck?: ReactNode;
  /** Their own video is still here, and the other one is gone. */
  lacksOther?: boolean;
};

/** A comparison from this phone: keeps what the climber changes, swaps its videos or deletes it. */
export function SavedCompare({
  comparison: first,
  sources,
  startLiningUp,
  onClose,
  onPicked,
  stuck,
  lacksOther = false,
}: SavedCompareProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { formatGrade } = useGradeFormat();
  const confirm = useConfirm();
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
  const borrowed = Boolean(comparison.videos.a.attempt || comparison.videos.b.attempt);
  const { picking, pick: pickTries } = useCompareTries({
    climb,
    owner: comparison.owner,
    surface: 'compare',
    onReady: onPicked,
  });
  const { open: openReel, sheet, isOpen: reelOpen } = useCompareReelSheet(comparison.owner, 'compare', onPicked);
  const [generation] = useState(captureAuthCredentialGeneration);
  const hosted = useCompareHosted(comparison.owner, generation, 'compare', onPicked);
  const { start: pickBesideHosted } = hosted;
  const { b: theirs } = comparison.videos;
  const { isPicking, pick: pickTheirs } = usePickTheirs(comparison, generation, onPicked);
  const pick = useCallback(() => {
    if (other.kind === 'climber' && other.video) {
      const { seconds, width, height } = theirs;
      pickBesideHosted({ id: other.video, climb, seconds, width, height, other });
    } else if (other.kind === 'climber' && other.reel) {
      openReel({ climb, link: other.reel, name: other.name });
    } else if (pickTheirs) {
      void pickTheirs();
    } else {
      void pickTries();
    }
  }, [other, theirs, climb, pickBesideHosted, openReel, pickTheirs, pickTries]);
  const remove = useCallback(async () => {
    const ask = (title: string) =>
      confirm({
        title,
        message: borrowed ? t('archiveCompare.deleteBody') : t('compare.deleteBody'),
        confirmLabel: t('compare.deleteConfirm'),
        cancelLabel: common('actions.cancel'),
        destructive: true,
      });
    let sure = await ask(t('compare.deleteTitle'));
    while (sure) {
      try {
        await deleteComparison(first);
        onClose();
        return;
      } catch (error) {
        reportError(error);
        // Asked again, because this page covers the app's own messages on iOS.
        sure = await ask(t('compare.deleteFailed'));
      }
    }
  }, [confirm, t, common, first, onClose, borrowed]);
  const actions = useMemo<CompareMenuAction[]>(
    () => [
      {
        label: t('compare.pickOthers'),
        systemIcon: 'photo.on.rectangle',
        dividerBefore: true,
        onSelect: pick,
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

  const getting =
    picking || isPicking || hosted.isGetting ? (
      <CompareGetting {...bar} words={t('offer.getting')} onCancel={hosted.isGetting ? hosted.cancel : undefined} />
    ) : null;
  // Both videos stop under the sheet, and are back where they were if it is closed again.
  const underSheet = reelOpen ? <ComparePage {...bar} menu={[]} /> : null;
  // Picking the other climber's video is all it takes then.
  const lacksTheirs = pickTheirs !== null && lacksOther;
  const canPickAgain = !borrowed || lacksTheirs;
  const missing = (
    <>
      <ComparePageText alert>{t('compare.missing')}</ComparePageText>
      {canPickAgain ? null : <ComparePageText>{t('archiveCompare.missing')}</ComparePageText>}
      {canPickAgain && moves.length > 0 ? <ComparePageText>{t('compare.missingMoves')}</ComparePageText> : null}
      {canPickAgain ? (
        <Button title={lacksTheirs ? t('archiveCompare.pick') : t('compare.pickAgain')} onPress={pick} />
      ) : null}
    </>
  );
  const page = sources ? (
    <CompareView
      {...bar}
      comparison={comparison}
      sources={sources}
      names={names}
      actions={actions}
      onChange={change}
      startLiningUp={startLiningUp && moves.length === 0}
      inPlaceOfVideos={getting ?? underSheet}
    />
  ) : (
    (getting ?? (
      <ComparePage {...bar} menu={actions}>
        {stuck ?? missing}
      </ComparePage>
    ))
  );
  return (
    <>
      {page}
      {sheet}
    </>
  );
}
