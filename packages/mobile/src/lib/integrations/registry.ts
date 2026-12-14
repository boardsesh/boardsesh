import { Platform } from 'react-native';
import type { SessionSummary } from '@boardsesh/shared-schema';
import type { IntegrationDefinition, SessionExportContext } from './types';
import { rememberIntegrationSessionEnd } from './session-finalization-events';
import { autoSaveToAppleHealth } from './apple-health';

// The integration catalog. Apple Health first (device-local, auto-saves on
// session end); Strava second (platform OAuth). Session-end intent is saved
// below, and the app-level runtime finalizes it after local writes settle.
export const INTEGRATIONS: IntegrationDefinition[] = [
  {
    id: 'apple-health',
    kind: 'device',
    isSupported: () => Platform.OS === 'ios',
    autoExportOnSessionEnd: async (summary, ctx) => {
      await autoSaveToAppleHealth(summary, ctx);
    },
  },
  {
    id: 'strava',
    kind: 'platform',
    // The current OAuth callback returns to the native app's custom scheme.
    isSupported: () => Platform.OS === 'ios' || Platform.OS === 'android',
    // The app-level durable finalizer asks the backend to upload after this
    // phone has saved its ticks/workout and the athlete has opted in.
  },
];

/** Integrations runnable on the current platform/device. */
export function getSupportedIntegrations(): IntegrationDefinition[] {
  return INTEGRATIONS.filter((integration) => integration.isSupported());
}

/**
 * Fire every supported integration's session-end export, fire-and-forget. Each
 * export is wrapped so a rejection can never surface as an unhandled rejection
 * or block the caller (the session-end navigation must not wait on Apple Health
 * or be derailed by it). Returns void synchronously.
 */
export function runSessionEndExports(summary: SessionSummary, ctx: SessionExportContext): void {
  void rememberIntegrationSessionEnd(summary.sessionId).catch((error: unknown) => {
    console.warn('[integrations] session finalization could not be saved:', error);
  });
  for (const integration of getSupportedIntegrations()) {
    const exportHook = integration.autoExportOnSessionEnd;
    if (!exportHook) {
      continue;
    }
    void exportHook(summary, ctx).catch((error: unknown) => {
      console.warn(`[integrations] ${integration.id} session-end export failed:`, error);
    });
  }
}
