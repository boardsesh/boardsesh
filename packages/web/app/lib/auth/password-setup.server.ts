import 'server-only';
import { setPasswordMode } from '@boardsesh/auth-protocol';
import { accountEmailProofsEnabled } from '@boardsesh/db/queries/account-email';
import { browserSessionRouteMode } from './browser-session-mode.server';
import { wwwFirstPasswordStaged } from './first-password-command-client.server';
import { webPasswordMode } from './password-command-client.server';

export type PasswordSetupMode = 'legacy' | 'challenge' | 'recovery' | 'support';

/** A staged credential store must never fall back to a legacy password write. */
export function passwordSetupMode(): PasswordSetupMode {
  if (!accountEmailProofsEnabled()) {
    return 'legacy';
  }
  const browser = browserSessionRouteMode();
  if (browser.kind === 'better-auth' && wwwFirstPasswordStaged()) {
    return 'challenge';
  }
  if (browser.kind === 'legacy' && webPasswordMode() === 'legacy' && setPasswordMode(process.env) === 'legacy') {
    return 'recovery';
  }
  return 'support';
}
