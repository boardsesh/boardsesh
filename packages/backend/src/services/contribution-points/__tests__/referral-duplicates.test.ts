/**
 * The database guards behind invite points (#8409 PR 8, referral-integration.md
 * 4.2 and 5.2), on the real test Postgres:
 *
 * - `contribution_points_referral_once_idx` allows one live row per invited
 *   climber and kind across every inviter, and leaves revoked rows and other
 *   kinds alone;
 * - `contribution_override_events` accepts only the two audit actions.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { contributionOverrideEvents, contributionPoints } from '@boardsesh/db/schema';

vi.mock('../../analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));

import { db } from '../../../db/client';
import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { resetLedger, seedAccountsAndClimbs, SENDER, SETTERS } from './fixtures';

const [INVITER_A, INVITER_B] = SETTERS;
const INVITEE = SENDER;

function inviteRow(
  userId: string,
  kind: 'community_referral_activation' | 'community_referral_retention',
  revoked = false,
): typeof contributionPoints.$inferInsert {
  return {
    userId,
    actorId: INVITEE,
    kind,
    category: 'community',
    sourceType: 'referral',
    sourceId: INVITEE,
    bucket: '2026-11',
    points: 10,
    configVersion: 1,
    earnedAt: new Date('2026-11-08T00:00:00Z'),
    revokedAt: revoked ? new Date('2026-11-20T00:00:00Z') : null,
    revokeReason: revoked ? 'invite_removed' : null,
  };
}

beforeAll(async () => {
  await setupWorkerDatabase();
});

beforeEach(async () => {
  await seedAccountsAndClimbs();
  await resetLedger();
});

afterAll(async () => {
  await resetLedger();
});

describe('one live invite row per invited climber and kind', () => {
  it('refuses a second live row for the same invitee under another inviter', async () => {
    await db.insert(contributionPoints).values(inviteRow(INVITER_A, 'community_referral_activation'));
    await expect(
      db.insert(contributionPoints).values(inviteRow(INVITER_B, 'community_referral_activation')),
    ).rejects.toMatchObject({ cause: { code: '23505', constraint_name: 'contribution_points_referral_once_idx' } });
  });

  it('allows a live row beside revoked ones, and one row of each kind', async () => {
    await db
      .insert(contributionPoints)
      .values([
        inviteRow(INVITER_A, 'community_referral_activation', true),
        inviteRow(INVITER_B, 'community_referral_activation'),
        inviteRow(INVITER_B, 'community_referral_retention'),
      ]);
    expect(await db.select().from(contributionPoints)).toHaveLength(3);
  });

  it('leaves other kinds with a shared source to the per-earner index', async () => {
    const help = { category: 'help', kind: 'help_rating_quality', sourceType: 'climb', bucket: '2026-W45' } as const;
    await db.insert(contributionPoints).values([
      { ...inviteRow(INVITER_A, 'community_referral_activation'), ...help },
      { ...inviteRow(INVITER_B, 'community_referral_activation'), ...help },
    ]);
    expect(await db.select().from(contributionPoints)).toHaveLength(2);
  });
});

describe('the override audit', () => {
  it('records vetoes and restores and refuses any other action', async () => {
    const event = {
      userId: INVITER_A,
      kind: 'community_referral_activation',
      sourceId: INVITEE,
      reason: 'Farmed invites',
      adminId: 'cp-admin',
    };
    await db.insert(contributionOverrideEvents).values([
      { ...event, action: 'vetoed' },
      { ...event, action: 'restored' },
    ]);
    await expect(
      db.insert(contributionOverrideEvents).values({ ...event, action: 'deleted' as 'vetoed' }),
    ).rejects.toMatchObject({ cause: { code: '23514', constraint_name: 'contribution_override_events_action_check' } });
    expect(await db.select().from(contributionOverrideEvents)).toHaveLength(2);
  });
});
