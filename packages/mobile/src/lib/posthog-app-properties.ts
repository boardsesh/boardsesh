import type { PostHog } from 'posthog-react-native';
import { resolveAnalyticsUserAgent } from './analytics-user-agent';
import { resolveAppEnvironment } from './app-environment';
import { reregisterOtaSuperProperties } from './analytics-ota-context';

// Registers the User-Agent as a super property on every event: the static,
// non-bot app constant on native, the real browser UA in the Expo browser app
// (see analytics-user-agent.web.ts), and nothing at all when that browser has
// no UA, so PostHog flags the event as it does on www. Exported so the call site is unit-testable:
// getPostHogClient() returns null before reaching its own call to this whenever
// analytics is disabled (no token, or __DEV__ — both hold in the test env), so
// the live path can't run in tests. Best-effort: a failure must never block
// analytics init.
export function registerMobileUserAgent(client: Pick<PostHog, 'register'>): void {
  const userAgent = resolveAnalyticsUserAgent();
  if (!userAgent) {
    return;
  }
  try {
    void Promise.resolve(client.register({ $raw_user_agent: userAgent })).catch((error: unknown) => {
      if (__DEV__) {
        console.warn('[analytics] failed to register $raw_user_agent super property', error);
      }
    });
  } catch (error) {
    if (__DEV__) {
      console.warn('[analytics] failed to register $raw_user_agent super property', error);
    }
  }
}

// Registers the resolved app environment ('production' / 'preview', shared with
// Sentry — see app-environment.ts) as a super property on every event. Without
// this, mobile PostHog events carried no environment tag at all — `pr-*` OTA
// preview traffic was indistinguishable from real production usage in every
// event except the once-per-launch `OTA Update Status` event (#3814). Exported
// like registerMobileUserAgent so the call site is unit-testable; same
// best-effort contract (a failure here must never block analytics init).
export function registerAppEnvironment(client: Pick<PostHog, 'register'>): void {
  try {
    void Promise.resolve(client.register({ environment: resolveAppEnvironment() })).catch((error: unknown) => {
      if (__DEV__) {
        console.warn('[analytics] failed to register environment super property', error);
      }
    });
  } catch (error) {
    if (__DEV__) {
      console.warn('[analytics] failed to register environment super property', error);
    }
  }
}

// The super properties that describe the app build rather than the person, so
// they belong on every event no matter who is signed in. Registered at client
// construction AND re-registered after analytics.reset(): PostHog's reset()
// clears every registered super property, and getPostHogClient() caches the
// singleton, so without a re-register a logout / forced sign-out / account
// switch drops them for the rest of the launch — `environment` (preview traffic
// would look like production again, reopening #3814) and `$raw_user_agent`
// (PostHog bot-filters events that have no UA).
export function registerAppSuperProperties(client: Pick<PostHog, 'register'>): void {
  registerMobileUserAgent(client);
  registerAppEnvironment(client);
  reregisterOtaSuperProperties(client);
}
