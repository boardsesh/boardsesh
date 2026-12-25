/**
 * Cash independence (#8409 PR 8, `referral-integration.md` 7), on the real
 * test Postgres: creator-deal cash and contributor points never move each
 * other.
 *
 * 1. Every cash action (a bonus approved then paid, a bonus held below its
 *    target, a deal ended, a deal created for another account) leaves the
 *    ledger as it was, before and after a worker run.
 * 2. Every ledger action (a veto and its restore on a deal invite, a veto of a
 *    whole cohort month, a supersede after a late activation, the hourly step,
 *    a deleted invitee, a rebuild) leaves `referral_bonuses`,
 *    `referral_reviews`, `referral_deals` and `referrals` as they were, but
 *    for the deleted invitee's own `referrals` row, which Codex's foreign key
 *    cascades.
 * 3. No ledger source imports Codex's cash code or cash tables (a static
 *    check of import specifiers, so a comment naming them does not trip it).
 * 4. A deal rule can never target `contributors`.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

vi.mock('../../analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));

import { asc, eq } from 'drizzle-orm';
import {
  contributionPoints,
  contributionTotals,
  referralBonuses,
  referralDeals,
  referralReviews,
  referrals,
} from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { createDeal, endDeal, reviewBonus } from '../../referrals/admin';
import { dealInput } from '../../referrals/logic';
import { reconcile, reviewThreshold } from '../../referrals/rewards';
import { deleteAccountOf } from './fixtures';
import { performReferralStep } from './scripted/referral-actions';
import { EQ_ADMIN, EQ_CROWD, EQ_USERS, rebuild, resetEquivalenceWorld, runWorker, useScriptClock } from './harness';

const [INVITER, OTHER_CREATOR] = EQ_USERS;
const INVITEES = EQ_CROWD.slice(0, 4);
const DAY_MS = 24 * 60 * 60 * 1000;
const SIGNUP = new Date('2026-03-02T09:00:00Z');
const TIMEOUT_MS = 180_000;
const flagOn = { contributorsEnabled: true };

const dealOf = (userId: string, instagram: string) => ({
  userId,
  instagram,
  startsAt: new Date().toISOString().slice(0, 10),
  currency: 'USD',
  budgetCents: 3500,
  rules: [
    { target: 'activation', threshold: 1, repeats: 3, amountCents: 1000 },
    { target: 'signup', threshold: 4, repeats: 1, amountCents: 500 },
  ],
});

/** Every ledger row, revoked ones too, and every totals row: what no cash action may change. */
async function ledgerSnapshot() {
  return {
    rows: await db.select().from(contributionPoints).orderBy(asc(contributionPoints.id)),
    totals: await db.select().from(contributionTotals).orderBy(asc(contributionTotals.userId)),
  };
}

/** Every cash row and every referral row: what no ledger action may change. */
async function cashSnapshot() {
  return {
    deals: await db.select().from(referralDeals).orderBy(asc(referralDeals.id)),
    bonuses: await db.select().from(referralBonuses).orderBy(asc(referralBonuses.id)),
    reviews: await db.select().from(referralReviews).orderBy(asc(referralReviews.id)),
    referrals: await db.select().from(referrals).orderBy(asc(referrals.userId)),
  };
}

/**
 * A creator deal with four invitees: the second to fourth activated, so they
 * hold positions 1 to 3 and the first can activate late. Codex accrues the
 * bonuses, then the worker credits the activation rows a week on.
 */
async function seedDeal(): Promise<string> {
  const dealId = await createDeal(EQ_ADMIN, dealOf(INVITER, 'eqcash'));
  for (const inviteeId of INVITEES) {
    await performReferralStep({ kind: 'invite', inviteeId, inviterId: INVITER, deal: true });
  }
  for (const inviteeId of INVITEES.slice(1)) {
    await performReferralStep({ kind: 'activate', inviteeId, activated: true });
  }
  await db.transaction((tx) => reconcile(tx, INVITER, dealId, { contributors: true }));
  vi.setSystemTime(new Date(SIGNUP.getTime() + 8 * DAY_MS));
  await runWorker(db, flagOn);
  return dealId;
}

/** The deal's first activation bonus and its signup bonus (rule ids are random, so found by price). */
async function bonusesOf(dealId: string) {
  const bonuses = await db
    .select()
    .from(referralBonuses)
    .where(eq(referralBonuses.dealId, dealId))
    .orderBy(asc(referralBonuses.occurrence));
  const activation = bonuses.find((bonus) => bonus.amountCents === 1000 && bonus.occurrence === 1);
  const signup = bonuses.find((bonus) => bonus.amountCents === 500);
  if (!activation || !signup || bonuses.length !== 4) {
    throw new Error('expected three activation bonuses and one signup bonus');
  }
  return { activation, signup };
}

beforeAll(async () => {
  await setupWorkerDatabase();
});

beforeEach(async () => {
  useScriptClock(SIGNUP);
  await resetEquivalenceWorld();
  await performReferralStep({ kind: 'initCutoff' });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('cash actions never move the ledger', () => {
  it(
    'leaves every ledger row and total as it was after each cash action, before and after a worker run',
    async () => {
      const dealId = await seedDeal();
      const ledger = await ledgerSnapshot();
      expect(ledger.rows.filter((row) => row.revokedAt === null)).toHaveLength(3);
      const { activation, signup } = await bonusesOf(dealId);
      expect([activation.status, signup.status]).toEqual(['pending', 'pending']);

      const cashActions: [string, () => Promise<unknown>][] = [
        ['approve', () => reviewBonus(EQ_ADMIN, { bonusId: activation.id, status: 'approved' })],
        [
          'pay',
          () =>
            reviewBonus(EQ_ADMIN, {
              bonusId: activation.id,
              status: 'paid',
              paidAt: new Date().toISOString(),
              reference: 'eq-payment-1',
            }),
        ],
        ['hold below target', () => db.transaction((tx) => reviewThreshold(tx, signup, false))],
        ['end the deal', () => endDeal(EQ_ADMIN, dealId)],
        ['another creator’s deal', () => createDeal(EQ_ADMIN, dealOf(OTHER_CREATOR, 'eqcashother'))],
      ];
      for (const [label, act] of cashActions) {
        await act();
        expect(await ledgerSnapshot(), label).toEqual(ledger);
        await runWorker(db, flagOn);
        expect(await ledgerSnapshot(), `${label}, after a worker run`).toEqual(ledger);
      }
      const { activation: paid, signup: held } = await bonusesOf(dealId);
      expect([paid.status, held.status, held.belowTarget]).toEqual(['paid', 'held', true]);
    },
    TIMEOUT_MS,
  );
});

describe('ledger actions never move cash', () => {
  it(
    'leaves every bonus, review, deal and referral row as it was after each ledger action',
    async () => {
      await seedDeal();
      const [firstInvitee, , , lastInvitee] = INVITEES;
      const credited = INVITEES.slice(1);
      const ledgerActions: [string, () => Promise<unknown>][] = [
        ['veto a deal invite', () => performReferralStep({ kind: 'vetoInvite', inviteeId: lastInvitee })],
        ['restore it', () => performReferralStep({ kind: 'restoreInvite', inviteeId: lastInvitee })],
        [
          'veto the whole cohort month',
          async () => {
            for (const inviteeId of credited) {
              await performReferralStep({ kind: 'vetoInvite', inviteeId });
            }
          },
        ],
        [
          'restore the cohort month',
          async () => {
            for (const inviteeId of credited) {
              await performReferralStep({ kind: 'restoreInvite', inviteeId });
            }
          },
        ],
        ['the hourly step', () => performReferralStep({ kind: 'advanceCutoff' })],
        ['a rebuild', () => rebuild()],
      ];
      for (const [label, act] of ledgerActions) {
        const cash = await cashSnapshot();
        await act();
        await runWorker(db, flagOn);
        expect(await cashSnapshot(), label).toEqual(cash);
      }

      // The late activation is Codex's own write; the supersede the ledger makes of it moves no cash.
      await performReferralStep({ kind: 'activate', inviteeId: firstInvitee, activated: true });
      vi.setSystemTime(new Date(SIGNUP.getTime() + 9 * DAY_MS));
      const beforeSupersede = await cashSnapshot();
      await runWorker(db, flagOn);
      const superseded = await db
        .select()
        .from(contributionPoints)
        .where(eq(contributionPoints.revokeReason, 'superseded'));
      expect(superseded.map((row) => [row.sourceId, row.points])).toEqual([[lastInvitee, 10]]);
      expect(await cashSnapshot()).toEqual(beforeSupersede);

      // A deleted invitee: only their own `referrals` row goes, by Codex's cascade.
      const beforeDeletion = await cashSnapshot();
      await deleteAccountOf(lastInvitee);
      await runWorker(db, flagOn);
      expect(await cashSnapshot()).toEqual({
        ...beforeDeletion,
        referrals: beforeDeletion.referrals.filter((row) => row.userId !== lastInvitee),
      });
    },
    TIMEOUT_MS,
  );
});

const SOURCE_DIR = fileURLToPath(new URL('..', import.meta.url));
const CASH_MODULES = [/(^|\/)referrals\/rewards(\.ts)?$/, /(^|\/)referrals\/admin(\.ts)?$/];
const CASH_TABLES = new Set(['referralDeals', 'referralBonuses', 'referralReviews']);

/** Every import or re-export in a source: its specifier and the names it binds. */
function importsOf(source: string): { specifier: string; names: string[] }[] {
  const found: { specifier: string; names: string[] }[] = [];
  const statement = /^\s*(?:import|export)\s+(?:type\s+)?(?:([\s\S]*?)\s+from\s+)?['"]([^'"]+)['"]/gm;
  for (const match of source.matchAll(statement)) {
    const names = (match[1] ?? '').match(/[A-Za-z_$][\w$]*/g) ?? [];
    found.push({ specifier: match[2], names });
  }
  for (const match of source.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    found.push({ specifier: match[1], names: [] });
  }
  return found;
}

/** What a ledger source may not import (section 7): Codex's cash modules, or a cash table from the schema. */
function cashImportsOf(source: string): string[] {
  return importsOf(source).flatMap(({ specifier, names }) => {
    if (CASH_MODULES.some((pattern) => pattern.test(specifier))) {
      return [specifier];
    }
    if (specifier === '@boardsesh/db/schema' || specifier.startsWith('@boardsesh/db/schema/')) {
      return names.filter((name) => CASH_TABLES.has(name)).map((name) => `${specifier} ${name}`);
    }
    return [];
  });
}

function ledgerSources(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) {
      return entry === '__tests__' ? [] : ledgerSources(path);
    }
    return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : [];
  });
}

describe('the ledger never imports cash code', () => {
  it('has no non-test source under services/contribution-points importing cash modules or tables', () => {
    const sources = ledgerSources(SOURCE_DIR);
    expect(sources.length).toBeGreaterThan(20);
    const offenders = sources.flatMap((path) =>
      cashImportsOf(readFileSync(path, 'utf8')).map((found) => `${path.slice(SOURCE_DIR.length)}: ${found}`),
    );
    expect(offenders).toEqual([]);
  });

  it('flags a cash import or table in either quote style, and ignores a comment that names them', () => {
    const flagged = [
      "import { reconcile } from '../referrals/rewards';",
      'import { setExclusion } from "../referrals/admin";',
      "export { reviewBonus } from '../referrals/admin';",
      "const cash = await import('../referrals/rewards');",
      "import {\n  contributionPoints,\n  referralBonuses,\n} from '@boardsesh/db/schema';",
    ];
    for (const source of flagged) {
      expect(cashImportsOf(source), source).not.toEqual([]);
    }
    const harmless = [
      '/** Never reconcile. Never reads referralDeals or referral_bonuses. */',
      "import { referrals, referralProgress } from '@boardsesh/db/schema';",
      "import { recordProgress } from '../referrals/alerts';",
    ];
    for (const source of harmless) {
      expect(cashImportsOf(source), source).toEqual([]);
    }
  });
});

describe('deal rules', () => {
  it('reject a rule that targets contributors', () => {
    const deal = dealOf(INVITER, 'eqcash');
    const withTarget = (target: string) => ({
      ...deal,
      budgetCents: 3000,
      rules: [{ target, threshold: 1, repeats: 3, amountCents: 1000 }],
    });
    expect(dealInput.safeParse(withTarget('activation')).success).toBe(true);
    expect(dealInput.safeParse(withTarget('contributors')).success).toBe(false);
  });
});
