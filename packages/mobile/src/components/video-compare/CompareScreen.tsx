import { lazy, Suspense, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SIDES, type Side } from '@boardsesh/video-compare';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { readComparison, videoUri } from '../../lib/video-compare/comparison-store';
import { ComparePage, ComparePageText } from './ComparePage';
import { SavedCompare, type OpenedComparison } from './SavedCompare';

const BorrowedCompare = lazy(() => import('./BorrowedCompare'));

async function openComparison(id: string | null, owner: string | undefined): Promise<OpenedComparison | null> {
  const comparison = id && owner ? await readComparison(id, owner) : null;
  if (!comparison) {
    return null;
  }
  if (comparison.videos.a.attempt || comparison.videos.b.attempt) {
    return { comparison, sources: null };
  }
  const [a, b] = SIDES.map((side: Side) => videoUri(comparison.videos[side]));
  return { comparison, sources: a && b ? { a, b } : null };
}

export type CompareScreenProps = {
  id: string | null;
  startLiningUp?: boolean;
  onClose: () => void;
  /** Two other videos were picked. Mount this again with their comparison. */
  onPicked: (id: string, lineUp: boolean) => void;
};

/** Finds a saved comparison and its videos on this phone. */
export function CompareScreen({ id, startLiningUp = false, onClose, onPicked }: CompareScreenProps) {
  const { t } = useTranslation('video');
  const [opened, setOpened] = useState<OpenedComparison | 'loading' | 'missing'>('loading');
  const { userId, isLoading } = useStoredUserId(true);
  useEffect(() => {
    if (isLoading) {
      return;
    }
    let current = true;
    void openComparison(id, userId)
      .catch(() => null)
      .then((found) => {
        if (current) {
          setOpened(found ?? 'missing');
        }
      });
    return () => {
      current = false;
    };
  }, [id, userId, isLoading]);

  if (typeof opened === 'string' || isLoading || opened.comparison.owner !== userId || opened.comparison.id !== id) {
    return (
      <ComparePage title={t('compare.title')} subtitle={null} menu={[]} onClose={onClose}>
        {opened === 'missing' ? <ComparePageText alert>{t('compare.missing')}</ComparePageText> : null}
      </ComparePage>
    );
  }
  if (opened.comparison.videos.a.attempt || opened.comparison.videos.b.attempt) {
    return (
      <Suspense fallback={null}>
        <BorrowedCompare
          comparison={opened.comparison}
          startLiningUp={startLiningUp}
          onClose={onClose}
          onPicked={onPicked}
        />
      </Suspense>
    );
  }
  return <SavedCompare {...opened} startLiningUp={startLiningUp} onClose={onClose} onPicked={onPicked} />;
}
