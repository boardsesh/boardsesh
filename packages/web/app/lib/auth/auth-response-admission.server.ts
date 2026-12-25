import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { getToken } from 'next-auth/jwt';
import { admitPresentedWebCredential, CredentialAuthorityUnavailable } from './credential-admission.server';
import { capturePresentedWebCredential } from './admitted-session.server';
import { CREDENTIAL_AUTHORITY_HEADER, unavailableCredentialResponse } from './credential-admission-response.server';
import { expoReturnUrlOf, redirectExpoOAuthResponse, type ExpoWebOAuthProvider } from './expo-web-oauth-return';
import { unavailablePasswordAuthResponse } from './password-command-auth.server';
import { isSecureCookieContext, sessionCookieNameCandidates } from './secure-cookies';
import { reportSignInUnavailable } from './sign-in-check.server';
import { unavailableProviderAuthResponse } from './web-oauth-request.server';
import { responseClearsNextAuthSession } from './web-signout-command.server';

type AuthRouteContext = { params: Promise<{ nextauth: string[] }> };

/** Trusted request-local acknowledgment; never supplied through an HTTP header. */
export type SignOutCompletion = (response: Response, credential: string) => void;

function deniedAuthResponse(action: string): Response {
  return NextResponse.json(action === 'session' ? {} : { error: 'Authentication required' }, {
    status: action === 'session' ? 200 : 401,
    headers: { 'Cache-Control': 'private, no-store', [CREDENTIAL_AUTHORITY_HEADER]: 'denied' },
  });
}

/**
 * The browser itself goes to a Google or Apple callback, so it needs a page, not
 * JSON. `withheld` is the answer we do not publish: it names the app's page when
 * the sign-in started there. The route sends a partner sign-in back itself.
 */
function unavailableProviderCallback(
  request: NextRequest,
  provider: ExpoWebOAuthProvider,
  withheld: Response | undefined,
): Response {
  reportSignInUnavailable('provider_admission');
  const response = unavailableProviderAuthResponse(request, false, provider);
  const appUrl = withheld && expoReturnUrlOf(withheld, provider, request.nextUrl.origin);
  return appUrl ? redirectExpoOAuthResponse(response, request, null, appUrl) : response;
}

/** Reconstruct the handler's fresh cookies with the public NextAuth codec. */
async function emittedCredentials(response: Response, requestUrl: string): Promise<string[]> {
  const nonemptyChunks = new Map<string, string>();
  const families = sessionCookieNameCandidates();
  for (const header of response.headers.getSetCookie()) {
    const pair = header.split(';', 1)[0] ?? '';
    const separator = pair.indexOf('=');
    if (separator < 0) {
      continue;
    }
    const name = pair.slice(0, separator).trim();
    if (!families.some((family) => name === family || name.startsWith(`${family}.`))) {
      continue;
    }
    const content = pair.slice(separator + 1).trim();
    // Host-only migration clears may follow a new Domain-scoped cookie of the
    // same name. Keep fresh values separately instead of overwriting with ''.
    if (!content) {
      continue;
    }
    if (nonemptyChunks.has(name) && nonemptyChunks.get(name) !== content) {
      throw new CredentialAuthorityUnavailable();
    }
    nonemptyChunks.set(name, content);
  }
  const credentials: string[] = [];
  for (const family of families) {
    const chunks = [...nonemptyChunks].filter(([name]) => name === family || name.startsWith(`${family}.`));
    if (chunks.length === 0) {
      continue;
    }
    const cookieHeader = chunks.map(([name, content]) => `${name}=${content}`).join('; ');
    const credential = await getToken({
      req: new NextRequest(requestUrl, { headers: { cookie: cookieHeader } }),
      cookieName: family,
      secureCookie: isSecureCookieContext(),
      secret: process.env.NEXTAUTH_SECRET,
      raw: true,
    });
    if (typeof credential !== 'string' || !credential.trim()) {
      throw new CredentialAuthorityUnavailable();
    }
    credentials.push(credential);
  }
  return credentials;
}

/**
 * Keep all NextAuth headers buffered until the exact emitted identity is freshly
 * admitted. A denied or uncertain A result publishes no cookie writes or clears.
 * This does not make browser Set-Cookie conditional on later account switches.
 */
export async function withAuthResponseAdmission(
  request: NextRequest,
  context: AuthRouteContext,
  invoke: (completeSignOut: SignOutCompletion) => Promise<Response>,
): Promise<Response> {
  const [action, provider] = (await context.params).nextauth;
  let withheld: Response | undefined;
  // Clearing a cookie needs no proof the account still exists, so an outage must
  // not stop a climber signing out. A known denial still answers as before.
  const isDenied = async (credential: string): Promise<boolean> => {
    try {
      return !(await admitPresentedWebCredential(credential));
    } catch (error) {
      if (action === 'signout' && error instanceof CredentialAuthorityUnavailable) {
        return false;
      }
      throw error;
    }
  };
  try {
    const captured = await capturePresentedWebCredential(request);
    if (captured && (action === 'session' || action === 'signout')) {
      if (await isDenied(captured.credential)) {
        return deniedAuthResponse(action);
      }
    }

    let acknowledgedSignOutResponse: Response | undefined;
    const response = await invoke((completedResponse, credential) => {
      if (
        action !== 'signout' ||
        !captured ||
        credential !== captured.credential ||
        !responseClearsNextAuthSession(completedResponse)
      ) {
        throw new CredentialAuthorityUnavailable();
      }
      acknowledgedSignOutResponse = completedResponse;
    });
    withheld = response;
    const produced = await emittedCredentials(response, request.url);
    if (produced.length > 0) {
      let admittedUserId: string | undefined;
      for (const credential of produced) {
        const userId = await admitPresentedWebCredential(credential);
        if (!userId) {
          return deniedAuthResponse(action);
        }
        if (admittedUserId !== undefined && admittedUserId !== userId) {
          throw new CredentialAuthorityUnavailable();
        }
        admittedUserId = userId;
      }
    } else if (captured && action !== 'signin' && action !== 'csrf' && action !== 'providers') {
      // An acknowledged denial necessarily makes this same credential fail its
      // next admission read. Publish that exact sign-out's clears after ACK;
      // every unacknowledged response retains the final deletion/revocation guard.
      const completedOwnSignOut =
        action === 'signout' && acknowledgedSignOutResponse === response && responseClearsNextAuthSession(response);
      if (!completedOwnSignOut && (await isDenied(captured.credential))) {
        return deniedAuthResponse(action);
      }
    }
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch (error) {
    if (error instanceof CredentialAuthorityUnavailable) {
      // A sign-in form reads the code word on the `url` of the answer.
      if (request.method === 'POST' && action === 'callback' && provider === 'credentials') {
        reportSignInUnavailable('password_admission');
        return unavailablePasswordAuthResponse(request.url);
      }
      if (action === 'callback' && (provider === 'google' || provider === 'apple')) {
        return unavailableProviderCallback(request, provider, withheld);
      }
      return unavailableCredentialResponse();
    }
    throw error;
  }
}
