/** Registration can commit without creating a session. Only an explicit
 * challenge from the new issuer allows an unauthenticated correction. */
export type AnonymousRegistration =
  | {
      success: true;
      authenticated: false;
      requiresVerification: true;
      emailSent: boolean;
      canCorrectEmail: boolean;
    }
  | { success: true; authenticated: false; requiresVerification: false; autoLoginUnavailable: true };

export function pendingVerification(emailSent: boolean, canCorrectEmail: boolean): AnonymousRegistration {
  return { success: true, authenticated: false, requiresVerification: true, emailSent, canCorrectEmail };
}
