import type { TFunction } from 'i18next';
import { deviceOnly, isWithinReach, newestAttemptFirst, type Attempt } from '../../lib/attempts/types';

/** In the order of the menu. A line goes between the groups. */
const GROUPS = {
  compareTries: 'watch',
  compareBeta: 'watch',
  shareInstagram: 'watch',
  changeLog: 'file',
  changeClimb: 'file',
  markSend: 'file',
  markAttempt: 'file',
  keepCopy: 'storage',
  updateCopy: 'storage',
  removeCopy: 'storage',
  exportOriginal: 'storage',
  evict: 'storage',
  removeRemote: 'storage',
  remove: 'gone',
} as const;
export type SelectionAction = keyof typeof GROUPS;

export type SelectionFacts = {
  /** Compare tries is on for this climber. */
  canCompare: boolean;
  /** This build can put a sticker on a video. */
  canDraw: boolean;
  /** Personal storage is on. */
  isSyncing: boolean;
  /** Up on Boardsesh, as far as this phone knows. */
  isPosted: (clip: Attempt) => boolean;
};

const climbKey = ({ boardName, climbUuid }: Attempt) => JSON.stringify([boardName, climbUuid]);
const isOneOf = (values: readonly string[]) => new Set(values).size === 1;

/** What can be done with the selected videos. Anything that can't be done is left out, never greyed. */
export function selectionActions(clips: readonly Attempt[], facts: SelectionFacts): SelectionAction[] {
  if (clips.length === 0) {
    return [];
  }
  const { canCompare, canDraw, isSyncing, isPosted } = facts;
  const one = clips.length === 1 ? clips[0] : null;
  const isOneClimb = isOneOf(clips.map(climbKey));
  const isOneOutcome = isOneOf(clips.map(({ outcome }) => outcome));
  const isSend = clips[0].outcome === 'send';
  const canOpen = clips.every((clip) => isWithinReach(clip, isSyncing));
  const hasBoth = isSyncing && !!one?.local && (one.cloud || !!one.transferPending);
  const offered: Record<SelectionAction, boolean> = {
    compareTries: canCompare && canOpen && clips.length === 2 && isOneClimb,
    compareBeta: canCompare && canOpen && one !== null,
    shareInstagram: canDraw && canOpen && (one !== null || (isOneOutcome && isSend)),
    changeLog: isOneClimb,
    // Its public copy is on this climb.
    changeClimb: !clips.some(isPosted),
    markSend: isOneOutcome && !isSend,
    markAttempt: isOneOutcome && isSend,
    keepCopy: clips.some(needsCopy),
    updateCopy: clips.some(hasOldCopy),
    removeCopy: clips.some(hasCopy),
    exportOriginal: canOpen && one !== null && (!one.link || !!one.isKept),
    evict: hasBoth && !!one?.canEvict,
    removeRemote: hasBoth,
    remove: clips.every(deviceOnly),
  };
  return (Object.keys(GROUPS) as SelectionAction[]).filter((action) => offered[action]);
}

/** The video itself is in their photos, so a copy in Boardsesh is only there when they asked for it. */
export const needsCopy = ({ link, isKept }: Attempt) => link === 'here' && !isKept;
export const hasOldCopy = ({ link, isCopyOld }: Attempt) => link === 'here' && !!isCopyOld;
export const hasCopy = ({ isKept }: Attempt) => !!isKept;

/** Whether a line goes above this one. */
export const startsGroup = (action: SelectionAction, before: SelectionAction | undefined) =>
  before !== undefined && GROUPS[action] !== GROUPS[before];

/** Count one post per climb. Keep older selected takes available for manual review. */
export function sendsToPost(clips: readonly Attempt[], isPostable: (clip: Attempt) => boolean) {
  const postable = clips.filter(isPostable);
  const newest = new Map<string, Attempt>();
  for (const clip of postable) {
    const before = newest.get(climbKey(clip));
    if (!before || newestAttemptFirst(clip, before) < 0) {
      newest.set(climbKey(clip), clip);
    }
  }
  const sends = [...newest.values()];
  const alternateIds = postable.filter((clip) => newest.get(climbKey(clip)) !== clip).map(({ id }) => id);
  return { sends, alternateIds, isNewestOnly: alternateIds.length > 0 };
}

/** Why Post doesn't count all of them. Nothing to explain while there is no send among them. */
export function leftOut(clips: readonly Attempt[], isPosted: (clip: Attempt) => boolean) {
  const sends = clips.filter(({ outcome }) => outcome === 'send');
  return sends.length === 0
    ? { attempts: 0, posted: 0 }
    : { attempts: clips.length - sends.length, posted: sends.filter(isPosted).length };
}

/** The line under "N selected": what Post does not do with all of them. */
export function selectionNote(
  t: TFunction<'video'>,
  { attempts, posted }: ReturnType<typeof leftOut>,
  isNewestOnly: boolean,
): string | undefined {
  const parts = [
    attempts > 0 && t('yours.staysPrivate', { count: attempts }),
    posted > 0 && t('yours.isPosted', { count: posted }),
    isNewestOnly && t('yours.newest'),
  ];
  return parts.filter(Boolean).join(' · ') || undefined;
}
