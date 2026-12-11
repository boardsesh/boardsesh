import { getMoonBoardCredentialsSecret } from '@boardsesh/crypto';

/**
 * MOONBOARD_CREDENTIALS_SECRET is missing, empty, or equal to the shared
 * credential key. Carries no secret material.
 */
export class MoonBoardCredentialKeyUnavailable extends Error {
  constructor() {
    super('MoonBoard credential encryption key is not configured');
    this.name = 'MoonBoardCredentialKeyUnavailable';
  }
}

/** MoonBoard credentials never use the shared key; a missing MoonBoard key stops the link before any login. */
export function assertMoonBoardCredentialKey(): void {
  try {
    getMoonBoardCredentialsSecret();
  } catch {
    throw new MoonBoardCredentialKeyUnavailable();
  }
}
