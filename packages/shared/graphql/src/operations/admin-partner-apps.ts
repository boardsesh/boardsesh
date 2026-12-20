import { gql } from 'graphql-request';
import type {
  AdminPartnerApp,
  AdminPartnerAppConnection,
  AdminPartnerAppHistoryEntry,
  AdminPartnerAppModerationResult,
  AdminPartnerAppsInput,
  AdminPartnerDeveloperEmailResult,
  AdminPartnerDeveloperModerationResult,
  BanPartnerDeveloperInput,
  SuspendPartnerAppInput,
  UnbanPartnerDeveloperInput,
  UnsuspendPartnerAppInput,
  UpdatePartnerAppLimitsInput,
  VerifyPartnerDeveloperEmailInput,
} from '@boardsesh/shared-schema';

const ADMIN_PARTNER_APP_FIELDS = `
  clientId name publisherName ownerUserId ownerName ownerEmail homepageUrl createdAt disabled suspendedAt suspensionReason
  suspendedByUserId suspendedByName ownerBan { reason bannedAt bannedByUserId bannedByName bannedUserId matchedByAddress } ownerIsAdmin ownerEmailVerified
  activeConnections newConnectionsLast24Hours maxActiveConnections maxNewConnectionsPerDay
`;

export const ADMIN_PARTNER_APPS = gql`
  query AdminPartnerApps($input: AdminPartnerAppsInput) {
    adminPartnerApps(input: $input) {
      apps { ${ADMIN_PARTNER_APP_FIELDS} }
      totalCount
      hasMore
    }
  }
`;

export const ADMIN_PARTNER_APP_HISTORY = gql`
  query AdminPartnerAppHistory($clientId: ID!) {
    adminPartnerAppHistory(clientId: $clientId) {
      id
      action
      actorUserId
      actorName
      reason
      createdAt
      previousMaxActiveConnections
      previousMaxNewConnectionsPerDay
      maxActiveConnections
      maxNewConnectionsPerDay
    }
  }
`;

export const UPDATE_PARTNER_APP_LIMITS = gql`
  mutation UpdatePartnerAppLimits($input: UpdatePartnerAppLimitsInput!) {
    updatePartnerAppLimits(input: $input) { ${ADMIN_PARTNER_APP_FIELDS} }
  }
`;

export const SUSPEND_PARTNER_APP = gql`
  mutation SuspendPartnerApp($input: SuspendPartnerAppInput!) {
    suspendPartnerApp(input: $input) { changed app { ${ADMIN_PARTNER_APP_FIELDS} } }
  }
`;

export const UNSUSPEND_PARTNER_APP = gql`
  mutation UnsuspendPartnerApp($input: UnsuspendPartnerAppInput!) {
    unsuspendPartnerApp(input: $input) { changed app { ${ADMIN_PARTNER_APP_FIELDS} } }
  }
`;

export const BAN_PARTNER_DEVELOPER = gql`
  mutation BanPartnerDeveloper($input: BanPartnerDeveloperInput!) {
    banPartnerDeveloper(input: $input) {
      changed developerUserId
      ban { reason bannedAt bannedByUserId bannedByName bannedUserId matchedByAddress }
      liftedBans { reason bannedAt bannedByUserId bannedByName bannedUserId matchedByAddress }
      apps { ${ADMIN_PARTNER_APP_FIELDS} }
    }
  }
`;

export const UNBAN_PARTNER_DEVELOPER = gql`
  mutation UnbanPartnerDeveloper($input: UnbanPartnerDeveloperInput!) {
    unbanPartnerDeveloper(input: $input) {
      changed developerUserId
      ban { reason bannedAt bannedByUserId bannedByName bannedUserId matchedByAddress }
      liftedBans { reason bannedAt bannedByUserId bannedByName bannedUserId matchedByAddress }
      apps { ${ADMIN_PARTNER_APP_FIELDS} }
    }
  }
`;

export const VERIFY_PARTNER_DEVELOPER_EMAIL = gql`
  mutation VerifyPartnerDeveloperEmail($input: VerifyPartnerDeveloperEmailInput!) {
    verifyPartnerDeveloperEmail(input: $input) {
      changed developerUserId
      apps { ${ADMIN_PARTNER_APP_FIELDS} }
    }
  }
`;

export type AdminPartnerAppsQueryVariables = { input?: AdminPartnerAppsInput };
export type AdminPartnerAppsQueryResponse = { adminPartnerApps: AdminPartnerAppConnection };
export type AdminPartnerAppHistoryQueryVariables = { clientId: string };
export type AdminPartnerAppHistoryQueryResponse = { adminPartnerAppHistory: AdminPartnerAppHistoryEntry[] };
export type UpdatePartnerAppLimitsMutationVariables = { input: UpdatePartnerAppLimitsInput };
export type UpdatePartnerAppLimitsMutationResponse = { updatePartnerAppLimits: AdminPartnerApp };
export type SuspendPartnerAppMutationVariables = { input: SuspendPartnerAppInput };
export type SuspendPartnerAppMutationResponse = { suspendPartnerApp: AdminPartnerAppModerationResult };
export type UnsuspendPartnerAppMutationVariables = { input: UnsuspendPartnerAppInput };
export type UnsuspendPartnerAppMutationResponse = { unsuspendPartnerApp: AdminPartnerAppModerationResult };
export type BanPartnerDeveloperMutationVariables = { input: BanPartnerDeveloperInput };
export type BanPartnerDeveloperMutationResponse = { banPartnerDeveloper: AdminPartnerDeveloperModerationResult };
export type UnbanPartnerDeveloperMutationVariables = { input: UnbanPartnerDeveloperInput };
export type UnbanPartnerDeveloperMutationResponse = { unbanPartnerDeveloper: AdminPartnerDeveloperModerationResult };
export type VerifyPartnerDeveloperEmailMutationVariables = { input: VerifyPartnerDeveloperEmailInput };
export type VerifyPartnerDeveloperEmailMutationResponse = {
  verifyPartnerDeveloperEmail: AdminPartnerDeveloperEmailResult;
};
