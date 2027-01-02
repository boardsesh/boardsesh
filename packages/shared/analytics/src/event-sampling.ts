import type { AnalyticsEventProperties } from './create-analytics';
import { SHARED_EVENTS } from './events';

export type AnalyticsEventSamplingResult = {
  included: boolean;
  properties: AnalyticsEventProperties | undefined;
};

export type AnalyticsEventSampler = (
  name: string,
  properties?: AnalyticsEventProperties,
) => AnalyticsEventSamplingResult;

const IMPRESSION_SAMPLE_RATE = 0.1;
const SAMPLING_VERSION = 1;
const SAMPLING_NAMESPACE = 'boardsesh-impressions-v1:';
const SAMPLING_PROPERTIES = [
  'analytics_sampling_version',
  'analytics_sample_cohort',
  'analytics_sample_rate',
  'analytics_sample_weight',
] as const;

/** The board scan when the app opens, which nobody asked for, runs on most opens. */
function isAppOpenScan(name: string, properties?: AnalyticsEventProperties): boolean {
  return name === SHARED_EVENTS.BoardQuickstartScanFinished && properties?.trigger === 'app_open';
}

function isSampled(name: string, properties?: AnalyticsEventProperties): boolean {
  return (
    name === SHARED_EVENTS.PlayDrawerActionsShown ||
    name === SHARED_EVENTS.WallControlShown ||
    isAppOpenScan(name, properties)
  );
}

/** Stable unsigned hash; the final mix spreads similar session keys across the range. */
function sessionIsIncluded(sessionId: string): boolean {
  let hash = 0x811c9dc5;
  const samplingKey = `${SAMPLING_NAMESPACE}${sessionId}`;
  for (let index = 0; index < samplingKey.length; index += 1) {
    hash = Math.imul(hash ^ samplingKey.charCodeAt(index), 0x01000193);
  }
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  const unsignedHash = (hash ^ (hash >>> 16)) >>> 0;
  return unsignedHash < 0x1_0000_0000 * IMPRESSION_SAMPLE_RATE;
}

/**
 * Keep both low-value impression events, and the board scan on app open, for the
 * same 10% of SDK sessions.
 * No identity or decision is stored: an existing session keeps its cohort
 * across relaunches, and a rotated SDK session gets its own decision.
 *
 * Full-rate events carry the cohort too, so actions and their sampled exposure
 * denominators can be compared within the same sessions. Rate and weight
 * describe this event's collection probability, not cohort membership.
 */
export function createSessionEventSampler(readSessionId: () => string | null | undefined): AnalyticsEventSampler {
  return (name, properties) => {
    const isSampledEvent = isSampled(name, properties);
    let sessionId: string | null | undefined;
    try {
      sessionId = readSessionId();
    } catch {
      // An SDK that cannot report its session must never cost us an event.
    }
    if (typeof sessionId !== 'string' || sessionId.trim().length === 0) {
      // Leave unrelated payloads alone unless they claim our reserved fields.
      const carriesSamplingProperties =
        properties !== undefined && SAMPLING_PROPERTIES.some((property) => Object.hasOwn(properties, property));
      if (!isSampledEvent && !carriesSamplingProperties) {
        return { included: true, properties };
      }
      return {
        included: true,
        properties: {
          ...properties,
          analytics_sampling_version: SAMPLING_VERSION,
          analytics_sample_cohort: 'unavailable',
          analytics_sample_rate: 1,
          analytics_sample_weight: 1,
        },
      };
    }

    const sessionIncluded = sessionIsIncluded(sessionId);
    const sampleRate = isSampledEvent ? IMPRESSION_SAMPLE_RATE : 1;
    return {
      included: !isSampledEvent || sessionIncluded,
      properties: {
        ...properties,
        analytics_sampling_version: SAMPLING_VERSION,
        analytics_sample_cohort: sessionIncluded ? 'included' : 'excluded',
        analytics_sample_rate: sampleRate,
        analytics_sample_weight: 1 / sampleRate,
      },
    };
  };
}
