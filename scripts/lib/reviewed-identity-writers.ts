interface ReviewedIdentityWriter {
  /** Direct writes in the file. Outside the authority folders a new one needs review here. */
  readonly writes?: number;
  /** The gate the file's legacy writes sit behind, which must stay in the file. */
  readonly gate?: string;
}

export const REVIEWED_IDENTITY_WRITERS: Readonly<Record<string, ReviewedIdentityWriter>> = {
  // Legacy writers: the shared gate and manifest check before the first write.
  'packages/backend/src/auth/current-store/legacy-native-oauth-identity.ts': {
    writes: 4,
    gate: 'lockLegacyIdentityWriterManifest(',
  },
  'packages/backend/src/handlers/native-auth.ts': { writes: 2, gate: 'requireHumanSubjectForIssuance(' },
  'packages/backend/src/graphql/resolvers/users/mutations.ts': {
    writes: 1,
    gate: 'beginLegacyAccountDeletion(',
  },
  'packages/backend/src/graphql/resolvers/board-presence/shared.ts': {
    writes: 1,
    gate: 'assertLegacyIdentityWriterAllowed(',
  },
  'packages/backend/src/auth/email-resolution/resolution.ts': { writes: 8, gate: 'lockLegacyIdentityWriterManifest(' },
  'packages/backend/src/auth/current-store/password-identity.ts': { gate: 'assertLegacyIdentityWriterAllowed(' },
  'packages/backend/src/auth/current-store/system-identities.ts': { gate: 'assertLegacyIdentityWriterAllowed(' },
  // Verification records follow the lock on the exact account. Both the
  // legacy web and backend writers call this helper inside their transaction.
  'packages/db/src/queries/account-email-proof.ts': { writes: 2, gate: ".for('update')" },
  // One shared manifest gate covers requests, confirmation and address moves.
  'packages/backend/src/auth/account-email/identity.ts': { writes: 4, gate: 'lockIdentityManifest(' },
  'packages/backend/src/auth/account-email/requests.ts': { writes: 6, gate: 'emailAuthority(' },
  // The operator import takes the gate. Pruning expired requests changes no identity.
  'packages/backend/src/auth/account-email/history.ts': { writes: 2, gate: 'lockIdentityManifest(' },
  // The operator switch itself: the gate held exclusively.
  'packages/backend/src/scripts/auth-authority.ts': { writes: 3, gate: 'lockAuthorityGateExclusively(' },
  // Per-account password guess counter (#7656): no identity, credential or user
  // id, only rejected-password counts by keyed digest. Fails open in 250 ms, so
  // it must never wait on the authority gate.
  // The fifth write is a give-back replay record in verificationTokens, which the existing cleanup removes.
  'packages/backend/src/auth/password-guess-windows.ts': { writes: 5 },
  // Documented legacy branches of the worker jobs; their staged modes go through the backend.
  'packages/db/src/jobs/system-user.ts': { writes: 1 },
  'packages/location-sync/src/upsert.ts': { writes: 1 },
  // Local fixtures, each refusing a non-loopback or non-development target.
  'packages/backend/src/scripts/seed-instructional-video.ts': { writes: 2 },
  'packages/db/scripts/create-test-user.ts': { writes: 2 },
  'packages/db/scripts/seed-ios-performance.ts': { writes: 1 },
  'packages/db/scripts/seed-social.ts': { writes: 2 },
  'packages/db/src/testing/dedup-replay.ts': { writes: 1 },
};
