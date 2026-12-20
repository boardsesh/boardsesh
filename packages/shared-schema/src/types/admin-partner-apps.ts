export interface AdminPartnerDeveloperBan {
  reason: string;
  bannedAt: string;
  bannedByUserId: string;
  bannedByName: string | null;
  bannedUserId: string;
  matchedByAddress: boolean;
}

export interface AdminPartnerApp {
  clientId: string;
  name: string | null;
  publisherName: string | null;
  ownerUserId: string;
  ownerName: string | null;
  ownerEmail: string | null;
  homepageUrl: string | null;
  createdAt: string;
  disabled: boolean;
  suspendedAt: string | null;
  suspensionReason: string | null;
  suspendedByUserId: string | null;
  suspendedByName: string | null;
  ownerBan: AdminPartnerDeveloperBan | null;
  ownerIsAdmin: boolean;
  ownerEmailVerified: boolean;
  activeConnections: number;
  newConnectionsLast24Hours: number;
  maxActiveConnections: number;
  maxNewConnectionsPerDay: number;
}

export interface AdminPartnerAppsInput {
  query?: string | null;
  limit?: number | null;
  offset?: number | null;
}

export interface AdminPartnerAppConnection {
  apps: AdminPartnerApp[];
  totalCount: number;
  hasMore: boolean;
}

export interface UpdatePartnerAppLimitsInput {
  clientId: string;
  maxActiveConnections: number;
  maxNewConnectionsPerDay: number;
}

export type AdminPartnerAppHistoryAction =
  | 'SUSPENDED'
  | 'UNSUSPENDED'
  | 'LIMITS_CHANGED'
  | 'DEVELOPER_BANNED'
  | 'DEVELOPER_UNBANNED'
  | 'DEVELOPER_EMAIL_VERIFIED';

export interface AdminPartnerAppHistoryEntry {
  id: string;
  action: AdminPartnerAppHistoryAction;
  actorUserId: string;
  actorName: string | null;
  reason: string | null;
  createdAt: string;
  previousMaxActiveConnections: number | null;
  previousMaxNewConnectionsPerDay: number | null;
  maxActiveConnections: number | null;
  maxNewConnectionsPerDay: number | null;
}

export interface AdminPartnerAppModerationResult {
  changed: boolean;
  app: AdminPartnerApp | null;
}

export interface AdminPartnerDeveloperModerationResult {
  changed: boolean;
  developerUserId: string;
  ban: AdminPartnerDeveloperBan | null;
  liftedBans: AdminPartnerDeveloperBan[];
  apps: AdminPartnerApp[];
}

export interface AdminPartnerDeveloperEmailResult {
  changed: boolean;
  developerUserId: string;
  apps: AdminPartnerApp[];
}

export interface SuspendPartnerAppInput {
  clientId: string;
  reason: string;
  developerMessage?: string | null;
}

export type UnsuspendPartnerAppInput = SuspendPartnerAppInput;

export interface BanPartnerDeveloperInput {
  developerUserId: string;
  reason: string;
  developerMessage?: string | null;
}

export interface UnbanPartnerDeveloperInput {
  developerUserId: string;
  reason: string;
}

export interface VerifyPartnerDeveloperEmailInput {
  developerUserId: string;
  /** The address the admin checked, exactly as shown. */
  email: string;
  reason: string;
}
