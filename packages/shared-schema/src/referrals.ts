/** Shared contract for the account, invitation and global admin screens. */
export type ReferralTarget = 'signup' | 'activation' | 'retention';
/**
 * Every count the referral screens and alerts read. Deal rules can only pay on
 * `ReferralTarget`; `contributors` (invitees who start earning contributor
 * points) drives the Community builder achievement and never a cash bonus.
 */
export type ReferralCountTarget = ReferralTarget | 'contributors';
export type ReferralStatus = 'pending' | 'held' | 'approved' | 'rejected' | 'paid';
export interface ReferralRuleInput {
  target: ReferralTarget;
  threshold: number;
  amountCents: number;
  /** 1 for a one-time milestone. A larger value pays each threshold-sized group up to this count. */
  repeats: number;
}
export interface ReferralRule extends ReferralRuleInput {
  id: string;
}
export interface ReferralCounts {
  signup: number;
  activation: number | null;
  retention: number | null;
  /** Null until the contributor ledger is on, and while signups are below 5. */
  contributors: number | null;
}
export interface ReferralBonus {
  id: string;
  ruleId: string;
  occurrence: number;
  amountCents: number;
  status: ReferralStatus;
  reason: string | null;
  paidAt: string | null;
  reference: string | null;
}
export interface ReferralDealInput {
  userId: string;
  instagram: string;
  shortName?: string | null;
  /** ISO date or timestamp. */
  startsAt: string;
  currency: string;
  budgetCents: number;
  rules: ReferralRuleInput[];
  /** Optional Apple-approved product page UUID. */
  applePageId?: string | null;
}
export interface ReferralDeal {
  id: string;
  userId: string;
  instagram: string;
  name: string;
  startsAt: string;
  endsAt: string;
  status: 'scheduled' | 'active' | 'expired' | 'ended';
  currency: string;
  budgetCents: number;
  counts: ReferralCounts;
  rules: ReferralRule[];
  bonuses: ReferralBonus[];
  needsReview: number;
}
export interface ReferralDashboard {
  name: string;
  username: string | null;
  counts: ReferralCounts;
  reminders: boolean;
  celebrations: boolean;
  deals: ReferralDeal[];
  /**
   * Whether contributor points are on (the `contribution-points` flag): the
   * app shows the Community builder bar and its footnote only then.
   */
  contributorPoints: boolean;
}
export interface ReferralEligibility {
  canClaim: boolean;
  /** ISO deadline from server signup time. */
  deadline: string;
  dismissed: boolean;
}
export interface ReferralCreator {
  instagram: string;
  name: string;
}
export interface ReferralAccount {
  userId: string;
  email: string;
  displayName: string | null;
  name: string | null;
}
export interface ReferralReviewInput {
  bonusId: string;
  status: Exclude<ReferralStatus, 'pending'>;
  reason?: string | null;
  paidAt?: string | null;
  reference?: string | null;
}

export const referralAchievements = [
  { key: 'firstInvite', target: 'signup', threshold: 1 },
  // Invitees earning you contributor points; equals COMMUNITY_BUILDER in
  // @boardsesh/contribution-points (a backend parity test checks it).
  { key: 'communityBuilder', target: 'contributors', threshold: 3 },
  { key: 'crewBuilder', target: 'activation', threshold: 5 },
  { key: 'regularCrew', target: 'retention', threshold: 10 },
  { key: 'ambassador', target: 'activation', threshold: 50 },
] as const;

/** The rollout only controls outgoing links. Both hosts always accept invitations. */
export function referralUrl(name: string, shortLinks = false) {
  return (shortLinks ? 'https://bse.sh/r/' : 'https://www.boardsesh.com/r/') + name;
}

export function parseReferralUrl(url: string): string | null {
  const match = /^https:\/\/(?:www\.boardsesh\.com|bse\.sh)\/r\/([a-z0-9]{1,32})\/?(?:[?#].*)?$/i.exec(url);
  return match ? match[1].toLowerCase() : null;
}

export function parseReferralName(input: string): string | null {
  const name = input.trim();
  return /^[a-z0-9]{1,32}$/i.test(name) ? name.toLowerCase() : parseReferralUrl(name);
}

const dealFields = `
  id userId instagram name startsAt endsAt status currency budgetCents needsReview
  counts { signup activation retention contributors }
  rules { id target threshold amountCents repeats }
  bonuses { id ruleId occurrence amountCents status reason paidAt reference }
`;
export const REFERRAL_DASHBOARD = `query ReferralDashboard {
  referralDashboard {
    name username reminders celebrations contributorPoints
    counts { signup activation retention contributors }
    deals { ${dealFields} }
  }
}`;
export const REFERRAL_ELIGIBILITY = 'query ReferralEligibility { referralEligibility { canClaim deadline dismissed } }';
export const SEARCH_REFERRAL_CREATORS =
  'query SearchReferralCreators($query: String!) { searchReferralCreators(query: $query) { instagram name } }';
/** Null dismisses automatic selection. An explicit claim remains possible within the deadline. */
export const CLAIM_REFERRAL = 'mutation ClaimReferral($name: String) { claimReferral(name: $name) }';
export const CLAIM_REFERRAL_USERNAME =
  'mutation ClaimReferralUsername($name: String!) { claimReferralUsername(name: $name) }';
export const SET_REFERRAL_ALERTS =
  'mutation SetReferralAlerts($reminders: Boolean!, $celebrations: Boolean!) { setReferralAlerts(reminders: $reminders, celebrations: $celebrations) }';
export const ADMIN_REFERRAL_DEALS = `query AdminReferralDeals { adminReferralDeals { ${dealFields} } }`;
export const ADMIN_REFERRAL_ACCOUNTS =
  'query AdminReferralAccounts($query: String!) { adminReferralAccounts(query: $query) { userId email displayName name } }';
export const CREATE_REFERRAL_DEAL =
  'mutation CreateReferralDeal($input: ReferralDealInput!) { createReferralDeal(input: $input) }';
export const END_REFERRAL_DEAL = 'mutation EndReferralDeal($id: ID!) { endReferralDeal(id: $id) }';
export const REVIEW_REFERRAL_BONUS =
  'mutation ReviewReferralBonus($input: ReferralReviewInput!) { reviewReferralBonus(input: $input) }';

export interface AdminReferralClaim {
  userId: string;
  signedUpAt: string;
  activatedAt: string | null;
  retainedAt: string | null;
  needsReview: boolean;
  excluded: boolean;
}
export const ADMIN_REFERRAL_CLAIMS =
  'query AdminReferralClaims($dealId: ID!) { adminReferralClaims(dealId: $dealId) { userId signedUpAt activatedAt retainedAt needsReview excluded } }';
export const SET_REFERRAL_EXCLUSION =
  'mutation SetReferralExclusion($dealId: ID!, $userId: ID!, $excluded: Boolean!, $reason: String!) { setReferralExclusion(dealId: $dealId, userId: $userId, excluded: $excluded, reason: $reason) }';

/** One invite as the admin points veto sees it (`referral-integration.md` 10). Global admins only. */
export interface AdminReferralInvite {
  referredUserId: string;
  signedUpAt: string;
  /** The UTC signup month, `YYYY-MM`: the invite's points cohort. */
  cohortMonth: string;
  /** Claimed under a paid creator deal. Points and cash stay separate either way. */
  dealAttributed: boolean;
  activated: boolean;
  retained: boolean;
  needsReview: boolean;
  excluded: boolean;
  /** An admin veto is in force on either invite kind. */
  vetoed: boolean;
  /** Points the inviter holds for this invite now (live ledger rows). */
  livePoints: number;
}
/** Lasting blocks on one inviter: they cover invites made after them too. */
export interface AdminReferralInviteBlocks {
  /** Every invite of this account, now and later, earns no points. */
  allInvites: boolean;
  /** UTC signup months (`YYYY-MM`, newest first) whose invites, now and later, earn no points. */
  months: string[];
}
export interface AdminReferralInviteEvent {
  kind: string;
  action: 'vetoed' | 'restored';
  reason: string;
  adminId: string;
  createdAt: string;
}
export const ADMIN_REFERRAL_INVITES =
  'query AdminReferralInvites($inviterId: ID!) { adminReferralInvites(inviterId: $inviterId) { referredUserId signedUpAt cohortMonth dealAttributed activated retained needsReview excluded vetoed livePoints } }';
export const ADMIN_REFERRAL_INVITE_EVENTS =
  'query AdminReferralInviteEvents($referredUserId: ID!) { adminReferralInviteEvents(referredUserId: $referredUserId) { kind action reason adminId createdAt } }';
export const SET_REFERRAL_INVITE_POINTS =
  'mutation SetReferralInvitePoints($referredUserId: ID!, $earnsPoints: Boolean!, $reason: String!) { setReferralInvitePoints(referredUserId: $referredUserId, earnsPoints: $earnsPoints, reason: $reason) }';
export const SET_REFERRAL_COHORT_POINTS =
  'mutation SetReferralCohortPoints($inviterId: ID!, $month: String!, $earnsPoints: Boolean!, $reason: String!) { setReferralCohortPoints(inviterId: $inviterId, month: $month, earnsPoints: $earnsPoints, reason: $reason) }';
export const ADMIN_REFERRAL_INVITE_BLOCKS =
  'query AdminReferralInviteBlocks($inviterId: ID!) { adminReferralInviteBlocks(inviterId: $inviterId) { allInvites months } }';
export const SET_REFERRAL_INVITER_POINTS =
  'mutation SetReferralInviterPoints($inviterId: ID!, $earnsPoints: Boolean!, $reason: String!) { setReferralInviterPoints(inviterId: $inviterId, earnsPoints: $earnsPoints, reason: $reason) }';
