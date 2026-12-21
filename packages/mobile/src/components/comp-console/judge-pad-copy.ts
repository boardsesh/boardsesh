import type { TFunction } from 'i18next';
import type { CompScoreRejection } from '@boardsesh/graphql/operations/comp-live';
import type { PadRefusal } from '../../lib/comps/comp-pad-refusals';
import type { CompControlNotice } from '../../lib/comps/use-comp-control';
import type { CompNotice } from './CompNotices';

// The judge pad's words that are built from data: names, climbs, and why the
// server turned a tap down. No React Native here, so the sentences can be
// tested on their own.

export type CompsT = TFunction<'comps'>;

/** A climber's name, or "Climber 7" when the snapshot has none. */
export function padName(t: CompsT, entrant: { name: string | null; runningOrder: number | null }): string {
  return entrant.name ?? t('pad.climber', { number: entrant.runningOrder ?? '?' });
}

/** "Climb 3 · Name", or "Climb 3" when the catalogue has no name for it. */
export function climbLabel(t: CompsT, climb: { position: number; name: string | null }): string {
  return climb.name
    ? t('console.climbNamed', { position: climb.position, name: climb.name })
    : t('console.climb', { position: climb.position });
}

/** One sentence per reason the server gives (`CompScoreRejection`), all of them. */
const REASON_TEXT: Record<CompScoreRejection, (t: CompsT) => string> = {
  already_skipped: (t) => t('pad.reason.already_skipped'),
  already_topped: (t) => t('pad.reason.already_topped'),
  below_start_rung: (t) => t('pad.reason.below_start_rung'),
  category_closed: (t) => t('pad.reason.category_closed'),
  duplicate_id: (t) => t('pad.reason.duplicate_id'),
  entrant_no_show: (t) => t('pad.reason.entrant_no_show'),
  entrant_out: (t) => t('pad.reason.entrant_out'),
  host_only: (t) => t('pad.reason.host_only'),
  ladder_moved_on: (t) => t('pad.reason.ladder_moved_on'),
  ladder_redo: (t) => t('pad.reason.ladder_redo'),
  missing_entrant: (t) => t('pad.reason.missing_entrant'),
  missing_rung: (t) => t('pad.reason.missing_rung'),
  missing_target: (t) => t('pad.reason.missing_target'),
  no_spare: (t) => t('pad.reason.no_spare'),
  not_through: (t) => t('pad.reason.not_through'),
  rung_not_active: (t) => t('pad.reason.rung_not_active'),
  rung_not_reached: (t) => t('pad.reason.rung_not_reached'),
  target_not_earlier: (t) => t('pad.reason.target_not_earlier'),
  unknown_entrant: (t) => t('pad.reason.unknown_entrant'),
  unknown_kind: (t) => t('pad.reason.unknown_kind'),
  unknown_rung: (t) => t('pad.reason.unknown_rung'),
  unknown_target: (t) => t('pad.reason.unknown_target'),
  wrong_category: (t) => t('pad.reason.wrong_category'),
};

/** Why the server turned a tap down, as a fragment after a colon. A reason this version doesn't know reads the generic one. */
export function reasonText(t: CompsT, reason: string | null): string {
  const text = reason && Object.hasOwn(REASON_TEXT, reason) ? REASON_TEXT[reason as CompScoreRejection] : null;
  return text ? text(t) : t('pad.reason.other');
}

/** "Undo for Sam didn't apply: the server never got that go." One line per refused tap. */
export function refusalLine(t: CompsT, refusal: PadRefusal): string {
  const why = reasonText(t, refusal.reason);
  const name = padName(t, refusal);
  switch (refusal.kind) {
    case 'top':
      return t('pad.refusal.top', { name, why });
    case 'fall':
      return t('pad.refusal.fall', { name, why });
    case 'withdraw':
      return t('pad.refusal.withdraw', { name, why });
    case 'void':
      return refusal.entrantUuid === null
        ? t('pad.refusal.voidUnknown', { why })
        : t('pad.refusal.void', { name, why });
    default:
      refusal.kind satisfies never;
      return t('pad.refusal.voidUnknown', { why });
  }
}

/**
 * A control move that didn't go as tapped, as a notice card: the conflict
 * sentence after someone else moved first, or why it failed. The id follows
 * the hook's counter, so a repeat conflict is a new card and read out again.
 */
export function controlNotice(t: CompsT, notice: CompControlNotice | null): CompNotice | null {
  if (!notice) {
    return null;
  }
  const line = notice.kind === 'conflict' ? t('console.conflict') : notice.message;
  return { id: `control-${notice.id}`, line };
}
