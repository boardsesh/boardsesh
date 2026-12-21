export type CredentialWriterContract =
  | 'private-registration-v1'
  | 'private-web-v1'
  | 'private-browser-v1'
  | 'private-provider-v1'
  | 'private-first-password-v1'
  | 'private-native-handoff-v1'
  | 'private-browser-renewal-v1'
  | 'private-registration-email-v1'
  | 'private-account-email-v1';
export type CredentialPrivilege = 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE';
export type CredentialColumnPrivilege = 'SELECT' | 'INSERT' | 'UPDATE' | 'REFERENCES';

/** The three private web commands only. Provisioning is deliberately separate. */
export const PRIVATE_WEB_CREDENTIAL_CAPABILITIES: Readonly<Record<string, readonly CredentialPrivilege[]>> =
  Object.freeze({
    users: ['SELECT', 'INSERT', 'UPDATE'],
    accounts: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    user_credentials: ['SELECT', 'INSERT', 'UPDATE'],
    user_profiles: ['INSERT'],
    verificationTokens: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    mobile_refresh_tokens: ['SELECT', 'UPDATE'],
    auth_account: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    auth_session: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    auth_credential_lineage: ['SELECT', 'INSERT', 'UPDATE'],
    auth_session_denials: ['SELECT', 'INSERT', 'UPDATE'],
    auth_email_projection: ['SELECT'],
    auth_email_reservations: ['SELECT', 'INSERT', 'UPDATE'],
    auth_email_reservation_members: ['SELECT', 'INSERT'],
    auth_subject_cutoffs: ['SELECT', 'INSERT', 'UPDATE'],
    auth_security_mutation_events: ['SELECT', 'INSERT'],
    auth_password_recovery_state: ['SELECT', 'INSERT', 'UPDATE'],
    auth_password_recovery_tokens: ['SELECT', 'INSERT', 'UPDATE'],
    auth_email_verification_state: ['SELECT', 'INSERT', 'UPDATE'],
    auth_email_verification_tokens: ['SELECT', 'INSERT', 'UPDATE'],
    auth_web_oauth_intents: ['SELECT', 'INSERT', 'UPDATE'],
    auth_web_oauth_commands: ['SELECT', 'INSERT'],
  });
for (const privileges of Object.values(PRIVATE_WEB_CREDENTIAL_CAPABILITIES)) {
  Object.freeze(privileges);
}

/** Browser correlation/intent commands share the credential LOGIN. Expiry
 * maintenance is a separate principal: no browser table DELETE is granted. */
export const PRIVATE_BROWSER_CREDENTIAL_CAPABILITIES: Readonly<Record<string, readonly CredentialPrivilege[]>> =
  Object.freeze({
    ...PRIVATE_WEB_CREDENTIAL_CAPABILITIES,
    auth_browser_bindings: Object.freeze(['SELECT', 'INSERT', 'UPDATE'] as const),
    auth_browser_intents: Object.freeze(['SELECT', 'INSERT', 'UPDATE'] as const),
  });

/** PostgreSQL row locks require UPDATE on at least one column. Keep member
 * identity keys immutable: only its observation timestamp gets that capability. */
export const PRIVATE_WEB_CREDENTIAL_COLUMN_CAPABILITIES: Readonly<
  Record<string, Readonly<Record<string, readonly CredentialColumnPrivilege[]>>>
> = Object.freeze({
  auth_email_reservation_members: Object.freeze({ observed_at: Object.freeze(['UPDATE'] as const) }),
});

/** Explicit provider security commands may revoke existing partner credentials.
 * They cannot mint grants/tokens, read token contents, or delete connections. */
export const PRIVATE_PROVIDER_CREDENTIAL_CAPABILITIES: Readonly<Record<string, readonly CredentialPrivilege[]>> =
  Object.freeze({
    ...PRIVATE_BROWSER_CREDENTIAL_CAPABILITIES,
    auth_provider_security_intents: Object.freeze(['SELECT', 'INSERT', 'UPDATE'] as const),
    auth_provider_reauthentication_receipts: Object.freeze(['SELECT', 'INSERT', 'UPDATE'] as const),
    oauth_verification: Object.freeze(['DELETE'] as const),
    oauth_grants: Object.freeze(['DELETE'] as const),
    oauth_access_token: Object.freeze(['DELETE'] as const),
    oauth_refresh_token: Object.freeze(['DELETE'] as const),
    oauth_consent: Object.freeze(['DELETE'] as const),
    oauth_refresh_ancestors: Object.freeze(['DELETE'] as const),
    oauth_consent_interactions: Object.freeze(['DELETE'] as const),
    oauth_session: Object.freeze(['DELETE'] as const),
  });
const selectOnly = Object.freeze(['SELECT'] as const);
const updateOnly = Object.freeze(['UPDATE'] as const);
const selectAndUpdate = Object.freeze(['SELECT', 'UPDATE'] as const);
export const PRIVATE_PROVIDER_CREDENTIAL_COLUMN_CAPABILITIES: Readonly<
  Record<string, Readonly<Record<string, readonly CredentialColumnPrivilege[]>>>
> = Object.freeze({
  ...PRIVATE_WEB_CREDENTIAL_COLUMN_CAPABILITIES,
  oauth_connections: Object.freeze({
    id: selectOnly,
    user_id: selectOnly,
    generation: selectAndUpdate,
    revoked_at: selectAndUpdate,
    revocation_reason: selectAndUpdate,
    updated_at: updateOnly,
  }),
  oauth_verification: Object.freeze({ identifier: selectOnly }),
  oauth_grants: Object.freeze({ authorization_code_id: selectOnly, connection_id: selectOnly }),
  oauth_access_token: Object.freeze({ user_id: selectOnly }),
  oauth_refresh_token: Object.freeze({ user_id: selectOnly }),
  oauth_consent: Object.freeze({ user_id: selectOnly }),
  oauth_refresh_ancestors: Object.freeze({ user_id: selectOnly }),
  oauth_consent_interactions: Object.freeze({ user_id: selectOnly }),
  oauth_session: Object.freeze({ user_id: selectOnly }),
});

/** UID-bound first-password confirmation adds one hash-only receipt relation.
 * Expiry scrubbing uses its reviewed UPDATE; deletion and other maintenance
 * remain outside this credential principal. */
export const PRIVATE_FIRST_PASSWORD_CREDENTIAL_CAPABILITIES: Readonly<Record<string, readonly CredentialPrivilege[]>> =
  Object.freeze({
    ...PRIVATE_PROVIDER_CREDENTIAL_CAPABILITIES,
    auth_first_password_challenges: Object.freeze(['SELECT', 'INSERT', 'UPDATE'] as const),
  });

/** Native browser handoff adds native credential creation explicitly. Old
 * contracts continue to refuse this grant; no native DELETE is permitted. */
export const PRIVATE_NATIVE_HANDOFF_CREDENTIAL_CAPABILITIES: Readonly<Record<string, readonly CredentialPrivilege[]>> =
  Object.freeze({
    ...PRIVATE_FIRST_PASSWORD_CREDENTIAL_CAPABILITIES,
    mobile_refresh_tokens: Object.freeze(['SELECT', 'INSERT', 'UPDATE'] as const),
  });

/** Renewal records cannot be deleted or have their frozen identity/evidence
 * rewritten. Only completion fields receive column-level UPDATE permission. */
export const PRIVATE_BROWSER_RENEWAL_CREDENTIAL_CAPABILITIES: Readonly<Record<string, readonly CredentialPrivilege[]>> =
  Object.freeze({
    ...PRIVATE_NATIVE_HANDOFF_CREDENTIAL_CAPABILITIES,
    auth_browser_renewals: Object.freeze(['SELECT', 'INSERT'] as const),
  });
export const PRIVATE_BROWSER_RENEWAL_CREDENTIAL_COLUMN_CAPABILITIES: Readonly<
  Record<string, Readonly<Record<string, readonly CredentialColumnPrivilege[]>>>
> = Object.freeze({
  ...PRIVATE_PROVIDER_CREDENTIAL_COLUMN_CAPABILITIES,
  auth_browser_renewals: Object.freeze({
    candidate_hash: updateOnly,
    result_version: updateOnly,
    completed_at: updateOnly,
    acknowledge_until: updateOnly,
  }),
});

/** Private password/OAuth commands only read and upsert address proofs.
 * The public email endpoints manage pending requests in the backend pool. */
const proofAccess = Object.freeze(['SELECT', 'INSERT', 'UPDATE'] as const);
export const PRIVATE_REGISTRATION_EMAIL_CREDENTIAL_CAPABILITIES: Readonly<
  Record<string, readonly CredentialPrivilege[]>
> = Object.freeze({
  ...PRIVATE_WEB_CREDENTIAL_CAPABILITIES,
  account_email_proofs: proofAccess,
});
export const PRIVATE_ACCOUNT_EMAIL_CREDENTIAL_CAPABILITIES: Readonly<Record<string, readonly CredentialPrivilege[]>> =
  Object.freeze({
    ...PRIVATE_BROWSER_RENEWAL_CREDENTIAL_CAPABILITIES,
    account_email_proofs: proofAccess,
  });
