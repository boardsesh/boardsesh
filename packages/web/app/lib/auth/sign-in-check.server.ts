import 'server-only';
import { findPostgresErrorCode } from '../observability/postgres-error-tags';
import { AuthBackendUnavailableError } from './auth-command-transport.server';

type SignInStep =
  | 'password'
  | 'password_email'
  | 'password_admission'
  | 'provider_start'
  | 'provider_email'
  | 'provider_account'
  | 'provider_admission'
  | 'native_oauth';

/** The SQLSTATE or the name of the error's class, which hold nothing of the request. A lost connection has neither. */
function failureReason(error: unknown): string | undefined {
  const className = error instanceof Error && error.name !== 'Error' ? error.name : undefined;
  return findPostgresErrorCode(error) ?? className;
}

/** One line in fixed words. No submitted address, credential or text of an error reaches the log. */
export function reportSignInUnavailable(step: SignInStep, error?: unknown): void {
  console.warn(JSON.stringify({ event: 'auth_sign_in_unavailable', step, reason: failureReason(error) }));
}

/** A sign-in we turn down on purpose. NextAuth's log says why, so `signInCheck` passes it on. */
export class SignInRefusedError extends Error {}

/**
 * Runs one read or write that a sign-in depends on. When it can't be done,
 * NextAuth gets an error whose message is the code word for that, because the
 * message is what it answers with and what it logs.
 */
export async function signInCheck<Outcome>(step: SignInStep, check: () => PromiseLike<Outcome>): Promise<Outcome> {
  try {
    return await check();
  } catch (error) {
    if (error instanceof SignInRefusedError) {
      throw error;
    }
    reportSignInUnavailable(step, error);
    throw new AuthBackendUnavailableError();
  }
}
