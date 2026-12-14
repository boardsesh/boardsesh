import {
  EARLY_ACCESS_LIVE_CLIMBERS,
  EARLY_ACCESS_NEW_PER_DAY,
  EXAMPLE_URL,
  OPENAPI_URL,
} from '@boardsesh/developer-docs';
import type { DeveloperDocsPublication } from './publication';

export function buildAgentIndex(pageIndex: string, publication: DeveloperDocsPublication): string {
  if (publication === 'unavailable') {
    return ['# Boardsesh Docs', '', '> Help with your boards.', '', pageIndex, ''].join('\n');
  }
  const resolveInvitation = () => {
    if (publication === 'invitation') {
      return 'Registration is invite-only. Email support@boardsesh.com for access.' as const;
    }
    if (publication === 'open') {
      return 'Registration is open. Sign in, confirm your email in the developer console, accept the developer terms, then register an app. Use a public native app for a CLI. For higher limits, email support@boardsesh.com with the app client ID.' as const;
    }
    return 'Partner developer documentation is currently unavailable.' as const;
  };
  const invitation = resolveInvitation();
  return [
    '# Boardsesh Docs',
    '',
    '> Help with your boards and the public APIs for apps.',
    '',
    invitation,
    '',
    'Developer console: https://www.boardsesh.com/developers/apps.',
    'API: https://api.boardsesh.com. OAuth issuer: https://api.boardsesh.com/api/auth. Resource: https://api.boardsesh.com/v1.',
    'Discovery: https://api.boardsesh.com/.well-known/oauth-authorization-server/api/auth.',
    `Defaults: ${EARLY_ACCESS_LIVE_CLIMBERS} active climbers and ${EARLY_ACCESS_NEW_PER_DAY} new connections per app per rolling 24 hours. Use only documented scopes.`,
    '',
    pageIndex,
    '',
    '## Files',
    '',
    `- [OpenAPI 3.1](${OPENAPI_URL}): canonical REST schemas and examples.`,
    `- [Standalone Node CLI](${EXAMPLE_URL}): PKCE loopback login, serialized refresh, durable JSON sync and disconnect. Node 22.18 or newer.`,
    '',
    'Never ask for Boardsesh passwords. Use the system browser, verify state and iss, and use PKCE S256.',
    'The first sync is a staged full replacement. Commit ticks and cursors atomically. A 410 requires a new full replacement.',
    'A 401 gets one refresh; invalid_grant requires reconnect. Honor Retry-After. Unknown fields and event types are additive.',
    'Support: support@boardsesh.com. Keep all credentials out of logs and source control.',
    '',
  ].join('\n');
}
