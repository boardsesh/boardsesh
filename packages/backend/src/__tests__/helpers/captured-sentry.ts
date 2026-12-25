import type * as Sentry from '@sentry/node';
import { vi } from 'vite-plus/test';

export type SentPayload = Record<string, unknown> & {
  exception?: {
    values: Array<{ type: string; value: string; stacktrace?: { frames: Array<Record<string, unknown>> } }>;
  };
  extra?: Record<string, unknown>;
  fingerprint?: string[];
  tags?: Record<string, string>;
};

/**
 * Starts the installed Sentry SDK and hands back the list that every payload it
 * would send is added to. Pass the options `instrument.ts` gave a mocked `init`,
 * so a hook dropped there fails the test.
 */
export async function captureSentry(options: Sentry.NodeOptions): Promise<SentPayload[]> {
  const sent: SentPayload[] = [];
  const { init } = await vi.importActual<typeof import('@sentry/node')>('@sentry/node');
  init({
    ...options,
    dsn: 'https://public@o0.ingest.sentry.io/1',
    enabled: true,
    tracesSampler: () => 1,
    // The SDK reads one from the variables of CI, and with one it also sends a session.
    release: 'test',
    transport: () => ({
      send: async (envelope) => {
        for (const [, payload] of envelope[1] as unknown as Array<[unknown, SentPayload]>) {
          sent.push(payload);
        }
        return { statusCode: 200 };
      },
      flush: async () => true,
    }),
  });
  return sent;
}

/** The errors among the payloads. The SDK sends other things too, such as sessions. */
export function errorEvents(sent: SentPayload[]): SentPayload[] {
  return sent.filter((payload) => payload.exception !== undefined);
}
