import i18n from 'i18next';

/** The email uses the app's selected language, including a user's in-app override. */
export function passwordEmailHeaders(): Record<string, string> {
  return i18n.language ? { 'Accept-Language': i18n.language } : {};
}

/** Only an explicit challenge can replace a credential error with a verification screen. */
export async function readPasswordRefusal(response: Response) {
  const fallback = `HTTP ${response.status}`;
  try {
    const body: unknown = await response.json();
    if (typeof body === 'object' && body !== null) {
      if (response.status === 403 && 'code' in body && body.code === 'EMAIL_VERIFICATION_REQUIRED') {
        return {
          error: 'email_not_verified',
          emailSent: 'emailSent' in body && body.emailSent === true,
        };
      }
      if ('error' in body && typeof body.error === 'string' && body.error) {
        return { error: body.error };
      }
    }
  } catch {
    // A proxy may have returned HTML. Keep only the status code.
  }
  return { error: fallback };
}
