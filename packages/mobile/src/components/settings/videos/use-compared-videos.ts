import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useStoredUserId } from '../../../hooks/use-current-user-id';
import { reportError } from '../../../lib/error-reporting';
import { comparedVideosSize, deleteComparison, dropOldVideos } from '../../../lib/video-compare/comparison-store';
import { useAuth } from '../../../providers/auth-provider';
import { useConfirm } from '../../../providers/dialog-provider';
import { useToast } from '../../../providers/toast-provider';
import { useComparisons } from '../../video-compare/use-comparisons';

export type ComparedVideos = { count: number; bytes: number; isDeleting: boolean; onDeleteAll: () => void };

/** The comparisons on this phone, as something that takes up room. Null without Compare tries, and until they are read. */
export function useComparedVideos(compares: boolean): ComparedVideos | null {
  const { t } = useTranslation('common');
  const confirm = useConfirm();
  const { showToast } = useToast();
  const { isAuthenticated } = useAuth();
  const { userId } = useStoredUserId(isAuthenticated);
  const saved = useComparisons(compares ? userId : undefined);
  const [isDeleting, setIsDeleting] = useState(false);

  const deleteAll = useCallback(async () => {
    const isSure = await confirm({
      title: t('video:settings.deleteAllTitle'),
      message: t('video:settings.deleteAllBody'),
      confirmLabel: t('video:settings.deleteAll'),
      cancelLabel: t('actions.cancel'),
      destructive: true,
    });
    if (!isSure || !saved) {
      return;
    }
    setIsDeleting(true);
    try {
      for (const { comparison } of saved) {
        await deleteComparison(comparison);
      }
      await dropOldVideos();
    } catch (error) {
      reportError(error);
      showToast(t('video:compare.deleteFailed'), 'error');
    } finally {
      setIsDeleting(false);
    }
  }, [confirm, saved, showToast, t]);

  const size = useMemo(
    () => saved && { count: saved.length, bytes: comparedVideosSize(saved.map(({ comparison }) => comparison)) },
    [saved],
  );
  return useMemo(
    () => size && { ...size, isDeleting, onDeleteAll: () => void deleteAll() },
    [size, isDeleting, deleteAll],
  );
}
