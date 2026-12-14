import type { AnalyticsCaptureOptions, AnalyticsPropertyValue, PostHogClient } from './client';
import type { AnalyticsEventSampler } from './event-sampling';
import { sanitizeForPosthog } from './sanitize';

// Properties as call sites pass them: optional fields may be `undefined` and are
// stripped by sanitizeForPosthog before reaching the SDK.
export type AnalyticsEventProperties = Record<string, AnalyticsPropertyValue | undefined>;

export type AnalyticsApi = {
  // Fire-and-forget event. Returns void to match the web call-site ergonomics
  // (the existing ~94 sites ignore the return). Skipped silently when gated.
  // `options.timestamp` backdates the event to when it happened; see
  // AnalyticsCaptureOptions.
  track(this: void, name: string, properties?: AnalyticsEventProperties, options?: AnalyticsCaptureOptions): void;
  // True when a client accepted the event, including an intentional sampling
  // drop. Exposure callers can then deduplicate it without retrying on renders.
  // False means the event was gated or no client was available.
  capture(this: void, name: string, properties?: AnalyticsEventProperties, options?: AnalyticsCaptureOptions): boolean;
  // Identity methods return whether the call was forwarded to a client.
  identify(this: void, distinctId: string, properties?: AnalyticsEventProperties): boolean;
  setPersonProperties(this: void, set?: AnalyticsEventProperties, setOnce?: AnalyticsEventProperties): boolean;
  reset(this: void): boolean;
};

export type CreateAnalyticsOptions = {
  // Return true to drop the call entirely. Evaluated per call so it can react to
  // navigation/runtime state — web passes its admin-page check, mobile its
  // env/`__DEV__` gate. Omit to never skip.
  shouldSkip?: () => boolean;
  // Invoked before every track() with the raw (unsanitized) name + properties.
  // Platforms wire this to a dev-only console logger.
  onDebug?: (name: string, properties?: AnalyticsEventProperties) => void;
  // Runs only after the platform gate and client check. Omit for full capture.
  eventSampler?: AnalyticsEventSampler;
};

// Platform-neutral wrapper around a lazily-resolved PostHog client. Everything
// that is identical across web and mobile lives here: the skip gate, undefined
// stripping, the null-client guard, and the "was it handled" boolean. Each platform
// supplies getClient() — its own gated, lazily-constructed SDK instance — and,
// optionally, a shouldSkip predicate and a debug hook.
export function createAnalytics(
  getClient: () => PostHogClient | null,
  options: CreateAnalyticsOptions = {},
): AnalyticsApi {
  const { shouldSkip, onDebug, eventSampler } = options;

  function resolveClient(): PostHogClient | null {
    if (shouldSkip?.()) {
      return null;
    }
    return getClient();
  }

  return {
    track(name, properties, options) {
      if (shouldSkip?.()) {
        return;
      }
      onDebug?.(name, properties);
      const client = getClient();
      if (!client) {
        return;
      }
      const sampledEvent = eventSampler?.(name, properties);
      if (sampledEvent?.included === false) {
        return;
      }
      const eventProperties = sampledEvent ? sampledEvent.properties : properties;
      // Only forward options when there are some, so every existing call still
      // reaches the SDK as the same two-argument capture.
      if (options) {
        client.capture(name, sanitizeForPosthog(eventProperties), options);
      } else {
        client.capture(name, sanitizeForPosthog(eventProperties));
      }
    },
    capture(name, properties, options) {
      const client = resolveClient();
      if (!client) {
        return false;
      }
      const sampledEvent = eventSampler?.(name, properties);
      if (sampledEvent?.included === false) {
        return true;
      }
      const eventProperties = sampledEvent ? sampledEvent.properties : properties;
      if (options) {
        client.capture(name, sanitizeForPosthog(eventProperties), options);
      } else {
        client.capture(name, sanitizeForPosthog(eventProperties));
      }
      return true;
    },
    identify(distinctId, properties) {
      const client = resolveClient();
      if (!client) {
        return false;
      }
      client.identify(distinctId, sanitizeForPosthog(properties));
      return true;
    },
    setPersonProperties(set, setOnce) {
      const client = resolveClient();
      if (!client) {
        return false;
      }
      client.setPersonProperties(sanitizeForPosthog(set), sanitizeForPosthog(setOnce));
      return true;
    },
    reset() {
      const client = resolveClient();
      if (!client) {
        return false;
      }
      client.reset();
      return true;
    },
  };
}
