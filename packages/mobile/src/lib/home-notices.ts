// The cards at the top of Home, above the sections, and the one rule they share:
// at most one draws. Several cards stacked over This week buried the sections, so
// the first notice that applies wins, in this order:
//
// 1. The logbook import, while a copy runs or a logbook has just landed: the
//    climber started it and is waiting on it.
// 2. The year recap, in December and January, for a year with a story.
// 3. The monthly support card (days 1 to 7, US iPhones).
// 4. The store prompt (the browser app on a phone).
//
// Each notice reports a decision from its own inputs, without drawing, so a card
// that loses never mounts: it records no impression and spends no monthly or
// one-time slot. None of them records being shown today; a close or a tap is the
// only thing any of them writes.

/** One notice's answer: it would draw, it is still reading what decides that, or it has nothing to say. */
export type HomeNoticeStatus = 'show' | 'waiting' | 'hidden';

/** A notice's decision, carrying what its card draws when it shows. */
export type HomeNoticeDecision<T> = { status: 'show'; notice: T } | { status: 'waiting' | 'hidden' };

export const HIDDEN_NOTICE: HomeNoticeDecision<never> = { status: 'hidden' };
export const WAITING_NOTICE: HomeNoticeDecision<never> = { status: 'waiting' };

/** The notices that decide from their own reads, in priority order. */
export const HOME_NOTICE_PRIORITY = ['logbookImport', 'yearRecap', 'support'] as const;
export type HomeDecidingNoticeId = (typeof HOME_NOTICE_PRIORITY)[number];
/** The store prompt decides inside its own component; being last, nothing waits on its answer. */
export type HomeNoticeId = HomeDecidingNoticeId | 'storePrompt';

/**
 * The one notice Home draws: the first that shows. A notice still reading holds
 * back every one after it, so a lower card never draws for a moment and is then
 * replaced under the climber's thumb. A read only waits while it is first in
 * flight: a paused (offline) or failed read is `hidden`, so the hold cannot last.
 * When none of them shows, the store prompt gets its turn and decides for itself.
 */
export function pickHomeNotice(
  statuses: Readonly<Record<HomeDecidingNoticeId, HomeNoticeStatus>>,
): HomeNoticeId | null {
  for (const noticeId of HOME_NOTICE_PRIORITY) {
    const status = statuses[noticeId];
    if (status === 'show') {
      return noticeId;
    }
    if (status === 'waiting') {
      return null;
    }
  }
  return 'storePrompt';
}
