import { and, eq } from 'drizzle-orm';
import { notifications } from '@boardsesh/db/schema';
import { db } from '../../db/client';
import { pushStrings } from '../push-catalogs';
import { readYearRecapActivity, type YearRecapActivity } from './activity';
import { resolveYearRecapPushFlag } from './flag';
import { YEAR_RECAP_DELIVERY_TTL_MS, yearRecapPushMinSends, yearRecapPushYear } from './schedule';

/**
 * What a queued year recap delivery sends (docs/product/year-recap-push.md):
 * the copy, in the device's locale, and the data the app routes a tap on.
 */

export const YEAR_RECAP_NOTIFICATION_TYPE = 'year_recap_ready' as const;

/**
 * The push's data.
 *
 * `type` is `follow`, with an empty `userId`, for app builds that came before
 * this push and do not know `year_recap_ready`: every JS bundle since the first
 * push handler opens the Profile tab for `follow`, and the Profile tab has never
 * read `userId`. So an old build, or one whose new Profile is off, lands on the
 * Profile instead of doing nothing. Builds that know this push read
 * `notificationType` and `recapYear` before `type` and open the year's story.
 * Nothing in it names the climber.
 */
export function yearRecapPushData(notificationUuid: string, year: number) {
  return {
    type: 'follow',
    userId: '',
    notificationType: YEAR_RECAP_NOTIFICATION_TYPE,
    notificationUuid,
    recapYear: String(year),
  } as const;
}

function countText(count: number, one: string, other: string): string {
  return (count === 1 ? one : other).replaceAll('{{count}}', () => String(count));
}

// i18n-keep notifications.push.yearRecapReadyTitle
// i18n-keep notifications.push.yearRecapReadyBody
// i18n-keep notifications.push.yearRecapSends_one
// i18n-keep notifications.push.yearRecapSends_other
// i18n-keep notifications.push.yearRecapDays_one
// i18n-keep notifications.push.yearRecapDays_other
/** "Your 2026 on the wall is ready" / "64 sends over 38 days, month by month." Volume and days, never a grade. */
export function yearRecapPushCopy(locale: string, year: number, activity: YearRecapActivity) {
  const push = pushStrings(locale);
  const sends = countText(activity.sends, push.yearRecapSends_one, push.yearRecapSends_other);
  const days = countText(activity.climbingDays, push.yearRecapDays_one, push.yearRecapDays_other);
  return {
    title: push.yearRecapReadyTitle.replaceAll('{{year}}', () => String(year)),
    body: push.yearRecapReadyBody.replaceAll('{{sends}}', () => sends).replaceAll('{{days}}', () => days),
  };
}

/**
 * The push for one queued delivery, checked again before every attempt: the
 * flag still on, the notice still this climber's, still inside the push window
 * and within YEAR_RECAP_DELIVERY_TTL_MS of being queued (a push held up past
 * the climber's hour is dropped, not sent late), and a year that still clears
 * the bar. The numbers are counted at send time.
 *
 * Throws while PostHog does not answer for the flag, so pg-boss retries the
 * delivery: returning null would skip it for good and burn the climber's push
 * for the year on an outage.
 */
export async function yearRecapPushTarget(
  notificationUuid: string,
  recipientId: string,
  locale: string,
  executor: Parameters<typeof readYearRecapActivity>[2] = db,
  now: Date = new Date(),
) {
  // Awaited, not read from the cache: an off answer skips the delivery for good.
  const flag = await resolveYearRecapPushFlag();
  if (flag.source === 'no-answer') {
    throw new Error('YEAR_RECAP_PUSH_FLAG_UNANSWERED');
  }
  if (!flag.enabled) {
    return null;
  }
  const [notice] = await executor
    .select({
      recipientId: notifications.recipientId,
      year: notifications.entityId,
      queuedAt: notifications.createdAt,
    })
    .from(notifications)
    .where(and(eq(notifications.uuid, notificationUuid), eq(notifications.type, YEAR_RECAP_NOTIFICATION_TYPE)))
    .limit(1);
  if (!notice || notice.recipientId !== recipientId || !/^\d{4}$/.test(notice.year ?? '')) {
    return null;
  }
  const year = Number(notice.year);
  if (yearRecapPushYear(now) !== year || now.getTime() - notice.queuedAt.getTime() > YEAR_RECAP_DELIVERY_TTL_MS) {
    return null;
  }
  const { sends, climbingDays } = await readYearRecapActivity(recipientId, year, executor);
  if (sends < yearRecapPushMinSends()) {
    return null;
  }
  return {
    copy: yearRecapPushCopy(locale, year, { sends, climbingDays }),
    data: yearRecapPushData(notificationUuid, year),
  };
}
