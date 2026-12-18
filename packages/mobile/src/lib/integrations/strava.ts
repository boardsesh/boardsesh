import { nativeAppVariant, nativeIdentity } from '../native-app-identity';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import {
  CREATE_INTEGRATION_OAUTH_HANDOFF,
  type CreateIntegrationOAuthHandoffResponse,
  type CreateIntegrationOAuthHandoffVariables,
} from '@boardsesh/graphql/operations/integrations';
import { track } from '../analytics';
import { reportHandledError } from '../error-reporting';
import { parseDeepLinkQueryParams } from '../deep-link-query';
import { BACKEND_URL } from '../env';
import { getHttpClient } from '../graphql/client';
import { extractGraphqlCode } from '../graphql/extract-error-message';

/** `full`: every athlete slot is taken. An expected answer, not a failure. */
export type StravaConnectResult = 'connected' | 'error' | 'cancelled' | 'full';

/** Where the climber tapped Connect. Sent with the connect analytics. */
export type StravaConnectSource = 'settings' | 'session_summary';

const STRAVA_REDIRECT_URL = `${nativeIdentity.scheme}://integrations/strava`;

/** The handoff mutation's `extensions.code` when every athlete slot is taken. */
export const INTEGRATION_FULL_CODE = 'INTEGRATION_FULL';
/** The OAuth callback's `reason` when the last slot went while the climber was on Strava. */
export const CAPACITY_FULL_REASON = 'capacity_full';

/**
 * Whether a failed handoff mint means "every slot is taken". Reads the code off
 * `GraphQLOperationError` (which lifts the first coded error's extensions) and
 * off a raw graphql-request error alike.
 */
export function isIntegrationFullError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const lifted = (error as { extensions?: { code?: unknown } | null }).extensions?.code;
  const code = typeof lifted === 'string' ? lifted : extractGraphqlCode(error);
  return code === INTEGRATION_FULL_CODE;
}

/** What the backend's final redirect says about the connect. */
export function readConnectRedirect(redirectUrl: string): Exclude<StravaConnectResult, 'cancelled'> {
  const params = parseDeepLinkQueryParams(redirectUrl);
  if (params.get('status') === 'connected') {
    return 'connected';
  }
  if (params.get('reason') === CAPACITY_FULL_REASON) {
    return 'full';
  }
  return 'error';
}

function finish(result: StravaConnectResult, source: StravaConnectSource): StravaConnectResult {
  if (result === 'connected') {
    track(SHARED_EVENTS.IntegrationConnected, { integration: 'strava', source });
  } else {
    track(SHARED_EVENTS.IntegrationConnectFailed, { integration: 'strava', source, reason: result });
  }
  return result;
}

/**
 * Connect the signed-in user's Strava account. Mints a short-lived single-use
 * handoff code over the authenticated GraphQL client (so the session token
 * never appears in a URL), opens the backend OAuth start URL in an auth
 * session browser, then reads the final redirect.
 *
 * - Handoff refused with INTEGRATION_FULL → 'full' (not reported: expected).
 * - Handoff mint fails otherwise (signed out, offline) → 'error'.
 * - Browser dismissed / cancelled → 'cancelled'.
 * - status=connected → 'connected'.
 * - reason=capacity_full → 'full'; any other redirect → 'error'.
 *
 * Every connect surface states that new sessions upload by themselves before
 * this runs, which is the consent the automatic uploads rest on; the handoff
 * carries `autoSyncOnConnect: true` to say so.
 *
 * Never throws: every failure maps to a result the caller can render.
 */
export async function connectStrava(source: StravaConnectSource): Promise<StravaConnectResult> {
  if (Platform.OS === 'web') {
    return 'error';
  }
  let handoff: string;
  try {
    // Every connect surface discloses the automatic uploads before the tap, so
    // this client may ask for them to start on (old clients omit it: off).
    const variables: CreateIntegrationOAuthHandoffVariables = {
      provider: 'STRAVA',
      autoSyncOnConnect: true,
      ...(nativeAppVariant === 'dev' ? { appVariant: nativeAppVariant } : {}),
    };
    const response = await getHttpClient().request<CreateIntegrationOAuthHandoffResponse>(
      CREATE_INTEGRATION_OAUTH_HANDOFF,
      variables,
    );
    handoff = response.createIntegrationOAuthHandoff;
  } catch (error) {
    if (isIntegrationFullError(error)) {
      return finish('full', source);
    }
    reportHandledError(error, { tags: { source: 'integration', op: 'strava-connect', step: 'handoff' } });
    return finish('error', source);
  }
  if (!handoff) {
    return finish('error', source);
  }

  const startUrl = `${BACKEND_URL}/integrations/strava/start?handoff=${encodeURIComponent(handoff)}`;

  let result: WebBrowser.WebBrowserAuthSessionResult;
  try {
    result = await WebBrowser.openAuthSessionAsync(startUrl, STRAVA_REDIRECT_URL);
  } catch (error) {
    reportHandledError(error, { tags: { source: 'integration', op: 'strava-connect', step: 'auth-session' } });
    return finish('error', source);
  }

  if (result.type !== 'success') {
    return finish('cancelled', source);
  }
  return finish(readConnectRedirect(result.url), source);
}
