/**
 * The only production modules outside the partner folder that may reach into
 * it, and what each may load. None of these constructs an authority or opens a
 * pool: the authority itself comes only through the loader.
 */
export const PARTNER_ENTRY_POINTS: Readonly<Record<string, readonly string[]>> = {
  // The OAuth routes on the API host (F9).
  'packages/backend/src/handlers/partner-auth.ts': [
    '../auth/partner/load-authority',
    '../auth/partner/mode',
    '../auth/partner/routes',
  ],
  // The public /v1 API on the API host (F10).
  'packages/backend/src/handlers/public-api/router.ts': [
    '../../auth/partner/load-authority',
    '../../auth/partner/mode',
  ],
  // Hosted gym tools share the issuer's opaque-token checks and revocation
  // lock order. Authority construction still comes only through the loader.
  'packages/backend/src/mcp/gyms/auth.ts': [
    '../../auth/partner/load-authority',
    '../../auth/partner/bearer',
    '../../auth/partner/locks',
    'type ../../auth/partner/tables',
  ],
  'packages/backend/src/mcp/gyms/configuration.ts': ['../../auth/partner/mode'],
  'packages/backend/src/mcp/gyms/transport.ts': ['../../auth/partner/mode', 'type ../../auth/partner/bearer'],
  // Images reuse only the DNS-pinned network primitive, with no auth/runtime
  // initialization until an authorized tool explicitly requests a fetch.
  'packages/backend/src/mcp/gyms/media.ts': ['../../auth/partner/secure-resource-fetch'],
  // The developer console's GraphQL operations (F12), with the developer ban
  // lookup, asked before the loader. The `developer-registration` pause lives in
  // services/ (partner-registration-flag.ts) and reaches nothing in this folder.
  'packages/backend/src/graphql/resolvers/oauth-clients/partner-registration.ts': [
    '../../../auth/partner/developer-access',
    '../../../auth/partner/developer-ban',
    '../../../auth/partner/developer-email',
    '../../../auth/partner/load-authority',
    '../../../auth/partner/mode',
    '../../../auth/partner/registration-rules',
  ],
  // The admin page's suspend, unsuspend, ban, unban and verify email: plain SQL, whatever the mode,
  // and the console's recent-sign-in rule for suspend, ban and verify email.
  'packages/backend/src/graphql/resolvers/oauth-clients/admin-partner-moderation.ts': [
    '../../../auth/partner/developer-ban',
    '../../../auth/partner/developer-change',
    '../../../auth/partner/moderation',
    '../../../auth/partner/registration-rules',
  ],
  // The admin app directory reads bans the console's way: by account, or by the address digest,
  // and each owner's email proof with the console's own predicate (developer-email is plain
  // Drizzle, already reached by the moderation resolver through developer-change).
  'packages/backend/src/graphql/resolvers/oauth-clients/admin-partner-apps.ts': [
    '../../../auth/partner/developer-ban',
    '../../../auth/partner/developer-email',
  ],
  // The retention sweep's job (F11), which runs whatever the mode and so must never load Better Auth.
  'packages/backend/src/services/partner-oauth-sweep.ts': ['../auth/partner/retention'],
  // Its gym MCP step, which deletes unconnected metadata clients in plain SQL and
  // borrows only the sweep's busy-error check and database type.
  'packages/backend/src/services/gym-mcp-client-retention.ts': ['../auth/partner/retention'],
  // The ops script: set-publisher applies registration's own name rules, and
  // suspend, unsuspend, ban, unban and verify-email are the moderation service (plain SQL).
  'packages/backend/src/scripts/partner-app-admin.ts': [
    '../auth/partner/moderation',
    '../auth/partner/registration-rules',
  ],
  // Account deletion takes a developer's partner app locks in the partner order
  // before its cascade reaches them (plain SQL, whatever the mode).
  'packages/backend/src/graphql/resolvers/users/mutations.ts': ['../../../auth/partner/locks'],
  // Connected apps' GraphQL operations (F16), which serve every mode and so must never load Better Auth.
  'packages/backend/src/graphql/resolvers/connected-apps/connected-apps.ts': [
    '../../../auth/partner/connected-apps',
    '../../../auth/partner/mode',
  ],
  // A type-only dependency cannot be promoted to a runtime import without review.
  'packages/backend/src/server.ts': ['./auth/partner/mode'],
  'packages/backend/src/graphql/resolvers/app-workouts/index.ts': [
    '../../../auth/partner/mode',
    'type ../../../auth/partner/tables',
  ],
  'packages/backend/src/graphql/resolvers/sessions/mutations.ts': [
    '../../../auth/partner/mode',
    'type ../../../auth/partner/tables',
  ],
  'packages/backend/src/graphql/resolvers/sessions/session-workouts.ts': ['type ../../../auth/partner/tables'],
  'packages/backend/src/handlers/public-api/workouts.ts': ['type ../../auth/partner/bearer'],
  // Climb images: the image token takes the keyring's secret type, and the image
  // routes take the mode type the router hands them. Neither loads anything.
  'packages/backend/src/handlers/public-api/image-token.ts': ['type ../../auth/partner/configuration'],
  'packages/backend/src/handlers/public-api/images.ts': ['type ../../auth/partner/mode'],
  // Public previews use the router's mode type and read listed climbs in a partner transaction.
  'packages/backend/src/handlers/public-api/kilter-preview.ts': ['type ../../auth/partner/mode'],
  'packages/backend/src/services/public-api/kilter-preview.ts': [
    '../../auth/partner/transaction',
    'type ../../auth/partner/tables',
  ],
  // Workout retention never scrubs while the partner API is held or off.
  'packages/backend/src/services/app-workout-maintenance.ts': ['../auth/partner/mode', 'type ../auth/partner/tables'],
  'packages/backend/src/services/public-api/workout-lifecycle.ts': [
    '../../auth/partner/locks',
    'type ../../auth/partner/tables',
  ],
  'packages/backend/src/services/public-api/workout-results.ts': ['type ../../auth/partner/tables'],
  'packages/backend/src/services/public-api/workout-seed.ts': ['type ../../auth/partner/tables'],
  'packages/backend/src/services/public-api/workouts.ts': [
    '../../auth/partner/api-access',
    '../../auth/partner/bearer',
    '../../auth/partner/configuration',
    '../../auth/partner/locks',
    '../../auth/partner/transaction',
    'type ../../auth/partner/tables',
  ],
  'packages/backend/src/services/room-manager/session-discovery.ts': ['type ../../auth/partner/tables'],
  // Webhooks share token checks and registration guards without loading the issuer.
  'packages/backend/src/services/partner-webhooks/authorization.ts': ['../../auth/partner/configuration'],
  'packages/backend/src/services/partner-webhooks/crypto.ts': ['../../auth/partner/configuration'],
  'packages/backend/src/services/partner-webhooks/events.ts': [
    '../../auth/partner/api-access',
    'type ../../auth/partner/tables',
  ],
  'packages/backend/src/services/partner-webhooks/settings.ts': [
    '../../auth/partner/developer-change',
    '../../auth/partner/registration-rules',
    '../../auth/partner/transaction',
    'type ../../auth/partner/tables',
  ],
  'packages/backend/src/services/partner-webhooks/worker.ts': ['../../auth/partner/mode'],
};
