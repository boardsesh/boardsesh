import { memo, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { BoardName } from '@boardsesh/shared-schema';
import { rankBySizeCompatibility } from './similar-climbs-utils';
import { useSimilarClimbs } from '../../lib/graphql/hooks/use-similar-climbs';

/**
 * Asks for the similar climbs while Similar climbs is the peek at the fold, and
 * hands back its collapsed line: the name its first card would show, that none
 * matched, or that the board needs downloading first. Mounted only then, so a
 * Similar climbs section further down asks for nothing. Same hook and key as the
 * section's own read, so expanding it costs no request.
 */
export const SimilarClimbsPeekRequest = memo(function SimilarClimbsPeekRequest({
  boardName,
  layoutId,
  sizeId,
  climbUuid,
  angle,
  onAnswer,
}: {
  boardName: BoardName;
  layoutId: number;
  sizeId: number;
  climbUuid: string;
  angle: number;
  onAnswer: (answer: SimilarClimbsPeek) => void;
}) {
  const { t } = useTranslation('session');
  const scope = useMemo(() => ({ boardName, layoutId, sizeId }), [boardName, layoutId, sizeId]);
  const { data: similarClimbs, source, isResolvingSource } = useSimilarClimbs(scope, climbUuid, angle);
  const closestName = similarClimbs ? (rankBySizeCompatibility(similarClimbs, sizeId)[0]?.climb.name ?? null) : null;
  // No answer yet: no line at all, never a spinner.
  const resolveLine = () => {
    if (similarClimbs) {
      if (closestName) {
        return t('mobile.similarClimbs.collapsedSummary', {
          name: closestName,
        });
      }
      return t('mobile.similarClimbs.collapsedEmpty');
    }
    if (source === 'download' && !isResolvingSource) {
      return t('mobile.similarClimbs.collapsedDownload');
    }
    return null;
  };
  const line = resolveLine();
  useEffect(() => {
    if (line !== null) {
      onAnswer({ climbUuid, angle, line });
    }
  }, [climbUuid, angle, line, onAnswer]);
  return null;
});

/** The collapsed line and the climb it was read for. */
export type SimilarClimbsPeek = { climbUuid: string; angle: number; line: string };
