import type { Climb } from '@boardsesh/shared-schema';
import type { TFunction } from 'i18next';
import type { BoardConfig } from '../../providers/drawer-host-provider';

/**
 * My climbs has two sides: what the climber published and their drafts, from
 * every board. Drafts used to live only at the bottom of the creator and behind
 * the Climbs list's Collections filter, and climbers could not find them.
 */
export type MyClimbsSegment = 'published' | 'drafts';

/** Query-key root of the owner's drafts list, for the screens and mutations that refresh it. */
export const MY_DRAFT_CLIMBS_QUERY_KEY = ['myDraftClimbs'] as const;

/** Narrows the `segment` route param; anything else is "not asked for". */
export function parseMyClimbsSegment(raw: unknown): MyClimbsSegment | null {
  return raw === 'drafts' || raw === 'published' ? raw : null;
}

/**
 * The side My climbs opens on. A link that names a side wins (the Climbs ⋯
 * "My drafts" row). Otherwise a climber who has
 * published nothing lands on Drafts, where their work is, and everyone else on
 * Published. Null while the published count is still loading and no side was
 * asked for: the caller shows Published until it knows.
 */
export function initialMyClimbsSegment({
  requested,
  publishedCount,
}: {
  requested: MyClimbsSegment | null;
  publishedCount: number | undefined;
}): MyClimbsSegment | null {
  if (requested) {
    return requested;
  }
  if (publishedCount === undefined) {
    return null;
  }
  return publishedCount === 0 ? 'drafts' : 'published';
}

/**
 * "8 climbs · 3 drafts" under the My climbs name. Undefined without drafts,
 * where the plain count does; the drafts alone while the climbs are unknown.
 */
export function myClimbsCountLabel(
  climbCount: number | undefined,
  draftCount: number | undefined,
  t: TFunction<'playlists'>,
): string | undefined {
  if (!draftCount) {
    return undefined;
  }
  const draftsLabel = t('library.smart.createdClimbs.draftCount', { count: draftCount });
  return climbCount === undefined ? draftsLabel : `${t('detail.climbCount', { count: climbCount })} · ${draftsLabel}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days since the draft's last edit, for `Climb Draft Opened`. Null when the time is missing or unreadable. */
export function draftAgeDays(updatedAt: string | null | undefined, now: number): number | null {
  if (!updatedAt) {
    return null;
  }
  const editedMs = Date.parse(updatedAt);
  if (!Number.isFinite(editedMs)) {
    return null;
  }
  return Math.max(0, Math.floor((now - editedMs) / DAY_MS));
}

/**
 * The board the creator opens a draft on: the climber's own saved board for the
 * draft's layout when they have one (`renderBoard`, resolved by the server
 * against their boards), else the board its row is drawn on (a size the draft
 * fits). Always at the angle the draft was saved at.
 */
export function draftEditBoard(
  climb: Pick<Climb, 'boardType' | 'angle' | 'renderBoard'>,
  rowBoard: BoardConfig,
): BoardConfig {
  const ownBoard = climb.renderBoard;
  const boardName = climb.boardType ?? rowBoard.boardName;
  if (ownBoard && boardName === rowBoard.boardName) {
    return {
      boardName,
      layoutId: ownBoard.layoutId,
      sizeId: ownBoard.sizeId,
      setIds: ownBoard.setIds.join(','),
      angle: climb.angle,
    };
  }
  return { ...rowBoard, angle: climb.angle };
}

/** Whether the draft is on another board type or layout than the active board, for `Climb Draft Opened`. */
export function isCrossBoardDraft(
  climb: Pick<Climb, 'boardType' | 'layoutId'>,
  activeBoard: { boardType: string; layoutId: number } | null | undefined,
): boolean {
  if (!activeBoard) {
    return true;
  }
  return climb.boardType !== activeBoard.boardType || climb.layoutId !== activeBoard.layoutId;
}

/** Painted holds in an Aurora frames string (`p{id}r{code}` per hold). */
export function countDraftHolds(frames: string | null | undefined): number {
  const matches = frames?.match(/p\d+r\d+/g);
  return matches ? matches.length : 0;
}

/**
 * The line under a draft's name: "15 holds · Kilter · 40° · 3 days ago". The
 * caller passes every part already translated; a part that is empty drops out.
 */
export function draftRowSubtitle(parts: { holds: string; board: string; angle: string; edited: string }): string {
  return [parts.holds, parts.board, parts.angle, parts.edited].filter((part) => part.length > 0).join(' · ');
}
