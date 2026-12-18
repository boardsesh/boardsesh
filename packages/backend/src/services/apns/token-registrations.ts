import { eq } from 'drizzle-orm';
import { activityPushTokens } from '@boardsesh/db/schema/app';
import { db } from '../../db/client';

export interface LiveActivityTokenRegistration {
  bundleId?: string;
  token: string;
  userId: string | null;
}

export async function getTokenRegistrationsForSession(sessionId: string): Promise<LiveActivityTokenRegistration[]> {
  const rows = await db
    .select({
      token: activityPushTokens.token,
      userId: activityPushTokens.userId,
      bundleId: activityPushTokens.bundleId,
    })
    .from(activityPushTokens)
    .where(eq(activityPushTokens.sessionId, sessionId));

  return rows.map((registration) => ({
    token: registration.token,
    bundleId: registration.bundleId,
    userId: registration.userId ?? null,
  }));
}

type Delivery = { sent: number; failed: number; stale: number };

/** A single APNs notification can address tokens from exactly one app. */
export async function sendByBundle(
  registrations: LiveActivityTokenRegistration[],
  bundleId: string,
  send: (group: LiveActivityTokenRegistration[]) => Promise<Delivery>,
): Promise<Delivery> {
  const registrationsByBundleId = new Map<string, LiveActivityTokenRegistration[]>();
  for (const registration of registrations) {
    const registrationBundleId = registration.bundleId ?? bundleId;
    const group = registrationsByBundleId.get(registrationBundleId) ?? [];
    group.push(registration);
    registrationsByBundleId.set(registrationBundleId, group);
  }
  const deliveries = await Promise.all([...registrationsByBundleId.values()].map((group) => send(group)));
  return deliveries.reduce(
    (totals, delivery) => ({
      sent: totals.sent + delivery.sent,
      failed: totals.failed + delivery.failed,
      stale: totals.stale + delivery.stale,
    }),
    { sent: 0, failed: 0, stale: 0 },
  );
}
