import { eq, and } from 'drizzle-orm';
import { referralDeals, referralNames } from '@boardsesh/db/schema';
import { ANDROID_PLAY_STORE_URL, IOS_APP_STORE_URL, classifyMarketingBrowser } from '@boardsesh/store-links';
import { db } from '../../db/client';
import { atSignup } from './accounts';

export function referralDestination(name: string, userAgent: string, applePageId: string | null) {
  const { desktop, platform } = classifyMarketingBrowser(userAgent);
  if (desktop) {
    return 'https://www.boardsesh.com/?bse_ref=' + encodeURIComponent(name);
  }
  if (platform === 'android') {
    const link = new URL(ANDROID_PLAY_STORE_URL);
    link.searchParams.set('referrer', new URLSearchParams({ bse_ref: name }).toString());
    return link.toString();
  }
  const link = new URL(IOS_APP_STORE_URL);
  if (applePageId) {
    link.searchParams.set('ppid', applePageId);
  }
  return link.toString();
}

export async function resolveInvitation(name: string, userAgent: string) {
  const [row] = await db
    .select({ userId: referralNames.userId, page: referralDeals.applePageId })
    .from(referralNames)
    .leftJoin(referralDeals, and(eq(referralDeals.userId, referralNames.userId), atSignup(new Date())))
    .where(eq(referralNames.name, name));
  return row?.userId ? referralDestination(name, userAgent, row.page) : null;
}
