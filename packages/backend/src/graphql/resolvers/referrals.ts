import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../db/client';
import { claimReferral, claimUsername, eligibility, searchCreators } from '../../services/referrals/accounts';
import { claims, createDeal, endDeal, lookupAccount, reviewBonus, setExclusion } from '../../services/referrals/admin';
import { dashboard, listDeals, setPreferences } from '../../services/referrals/dashboard';
import {
  listInviteBlocks,
  listInviteEvents,
  listInvites,
  setReferralCohortPoints,
  setReferralInvitePoints,
  setReferralInviterPoints,
} from '../../services/contribution-points/referral-veto';
import { applyRateLimit, requireAuthenticated } from './shared/helpers';
import { requireAdmin } from './social/roles';

async function member(ctx: ConnectionContext, operation: string, limit = 40) {
  requireAuthenticated(ctx);
  if (!ctx.userId) {
    throw new Error('Sign in required');
  }
  await applyRateLimit(ctx, limit, operation);
  return ctx.userId;
}
async function admin(ctx: ConnectionContext) {
  const userId = await member(ctx, 'referralAdmin', 60);
  await requireAdmin(ctx);
  return userId;
}
export const referralQueries = {
  referralEligibility: async (_: unknown, _args: unknown, ctx: ConnectionContext) =>
    eligibility(await member(ctx, 'referralEligibility')),
  referralDashboard: async (_: unknown, _args: unknown, ctx: ConnectionContext) =>
    dashboard(await member(ctx, 'referralDashboard')),
  searchReferralCreators: async (_: unknown, { query }: { query: string }, ctx: ConnectionContext) =>
    searchCreators(await member(ctx, 'searchReferralCreators'), query),
  adminReferralAccounts: async (_: unknown, { query }: { query: string }, ctx: ConnectionContext) => {
    await admin(ctx);
    return lookupAccount(query);
  },
  adminReferralDeals: async (_: unknown, _args: unknown, ctx: ConnectionContext) => {
    await admin(ctx);
    return listDeals(db);
  },
  adminReferralClaims: async (_: unknown, { dealId }: { dealId: string }, ctx: ConnectionContext) => {
    await admin(ctx);
    return claims(dealId);
  },
  adminReferralInvites: async (_: unknown, { inviterId }: { inviterId: string }, ctx: ConnectionContext) => {
    await admin(ctx);
    return listInvites(inviterId);
  },
  adminReferralInviteEvents: async (
    _: unknown,
    { referredUserId }: { referredUserId: string },
    ctx: ConnectionContext,
  ) => {
    await admin(ctx);
    return listInviteEvents(referredUserId);
  },
  adminReferralInviteBlocks: async (_: unknown, { inviterId }: { inviterId: string }, ctx: ConnectionContext) => {
    await admin(ctx);
    return listInviteBlocks(inviterId);
  },
};
export const referralMutations = {
  claimReferral: async (_: unknown, { name }: { name?: string | null }, ctx: ConnectionContext) =>
    claimReferral(await member(ctx, 'claimReferral', 15), name ?? null),
  claimReferralUsername: async (_: unknown, { name }: { name: string }, ctx: ConnectionContext) =>
    claimUsername(await member(ctx, 'claimReferralUsername', 5), name),
  setReferralAlerts: async (_: unknown, args: { reminders: boolean; celebrations: boolean }, ctx: ConnectionContext) =>
    setPreferences(await member(ctx, 'setReferralAlerts'), args.reminders, args.celebrations),
  createReferralDeal: async (_: unknown, { input }: { input: unknown }, ctx: ConnectionContext) =>
    createDeal(await admin(ctx), input),
  endReferralDeal: async (_: unknown, { id }: { id: string }, ctx: ConnectionContext) => endDeal(await admin(ctx), id),
  reviewReferralBonus: async (_: unknown, { input }: { input: unknown }, ctx: ConnectionContext) =>
    reviewBonus(await admin(ctx), input),
  setReferralExclusion: async (_: unknown, args: unknown, ctx: ConnectionContext) =>
    setExclusion(await admin(ctx), args),
  // Contributor points only (#8409 PR 8): never cash, never `referrals.excluded`.
  setReferralInvitePoints: async (_: unknown, args: unknown, ctx: ConnectionContext) =>
    setReferralInvitePoints(await admin(ctx), args),
  setReferralCohortPoints: async (_: unknown, args: unknown, ctx: ConnectionContext) =>
    setReferralCohortPoints(await admin(ctx), args),
  setReferralInviterPoints: async (_: unknown, args: unknown, ctx: ConnectionContext) =>
    setReferralInviterPoints(await admin(ctx), args),
};
