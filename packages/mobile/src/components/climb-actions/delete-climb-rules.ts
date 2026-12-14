import type { Climb } from '@boardsesh/shared-schema';
import { extractGraphqlCode } from '../../lib/graphql/extract-error-message';

/**
 * "Delete climb" for a setter's own spray climb (#5960), and "Delete draft"
 * for the climber's own draft on any board.
 *
 * The climb row is offered on the setter's own PUBLISHED spray climb on a live
 * wall. Whether anybody has logged the climb is the server's call alone
 * (`CLIMB_HAS_TICKS`): the app never has every tick, offline ones included, so
 * it does not guess. A draft is the climber's alone, so its row shows on every
 * board, archived spray walls included: a draft the creator can no longer open
 * must still be removable from My climbs. A climb hidden again after it was
 * public is not offered: other climbers may have logged it while it was public,
 * and the server refuses that delete (`CLIMB_WAS_PUBLISHED`).
 */
export function canDeleteClimb({
  climb,
  boardName,
  currentUserId,
  wallArchived,
}: {
  climb: Pick<Climb, 'userId' | 'is_draft' | 'published_at'> | null | undefined;
  boardName: string;
  currentUserId: string | null | undefined;
  wallArchived: boolean;
}): boolean {
  if (!climb || !currentUserId || climb.userId !== currentUserId) {
    return false;
  }
  if (climb.is_draft === true) {
    return climb.published_at == null;
  }
  return boardName === 'spray' && !wallArchived;
}

/** Why the server refused a delete, as far as the climber needs to know. */
export type DeleteClimbRefusal = 'hasTicks' | 'notFound' | 'notAllowed' | 'archived';

// `extensions.code` for each. Mirrors `DELETE_CLIMB_CODES` in the backend's
// `climbs/delete-climb.ts`, plus the wall's own archive code.
const REFUSAL_BY_CODE: Record<string, DeleteClimbRefusal> = {
  CLIMB_HAS_TICKS: 'hasTicks',
  CLIMB_NOT_FOUND: 'notFound',
  CLIMB_DELETE_NOT_ALLOWED: 'notAllowed',
  SPRAY_WALL_ARCHIVED: 'archived',
};

/** A failed delete's `extensions.code`, lifted onto the error or still in the raw GraphQL response. */
function deleteErrorCode(error: unknown): string | null {
  if (!error || typeof error !== 'object') {
    return null;
  }
  const lifted = (error as { extensions?: { code?: unknown } | null }).extensions?.code;
  return typeof lifted === 'string' ? lifted : extractGraphqlCode(error);
}

/** The refusal a failed delete was, or null for anything else (a dropped connection, a server error). */
export function deleteClimbRefusal(error: unknown): DeleteClimbRefusal | null {
  const code = deleteErrorCode(error);
  if (!code || !Object.hasOwn(REFUSAL_BY_CODE, code)) {
    return null;
  }
  return REFUSAL_BY_CODE[code];
}

type Translate = (key: string) => string;

/**
 * The toast for a failed draft delete. A draft that was public once and hidden
 * again stays (`CLIMB_WAS_PUBLISHED`): other climbers may have saved or logged
 * it while it was up. Anything else is the generic failure.
 */
export function deleteDraftErrorMessage(error: unknown, t: Translate): string {
  return deleteErrorCode(error) === 'CLIMB_WAS_PUBLISHED'
    ? t('mobile.climbActions.deleteDraft.wasPublished')
    : t('mobile.climbActions.deleteDraft.error');
}

/** The toast for a failed delete. Literal keys, so the i18n orphan check can find each one. */
export function deleteClimbErrorMessage(refusal: DeleteClimbRefusal | null, t: Translate): string {
  switch (refusal) {
    case 'hasTicks':
      return t('mobile.climbActions.deleteClimb.hasTicks');
    case 'notFound':
      return t('mobile.climbActions.deleteClimb.notFound');
    case 'notAllowed':
      return t('mobile.climbActions.deleteClimb.notAllowed');
    case 'archived':
      return t('mobile.climbActions.deleteClimb.archived');
    default:
      return t('mobile.climbActions.deleteClimb.error');
  }
}
