import { createRequire } from 'node:module';
import type { ErrorEvent, ReactNativeOptions } from '@sentry/react-native';

type Integrations = Extract<ReactNativeOptions['integrations'], unknown[]>;
type Browser = {
  BrowserClient: new (options: object) => { init: () => void; flush: (timeout: number) => PromiseLike<boolean> };
  setCurrentClient: (client: object) => void;
  captureException: (error: unknown, hint?: object) => void;
  withScope: (use: (scope: object) => void) => void;
  addBreadcrumb: (breadcrumb: object) => void;
  setTag: (key: string, value: unknown) => void;
  setContext: (key: string, value: object) => void;
  createTransport: (options: object, send: (request: { body: string }) => Promise<object>) => object;
  defaultStackParser: unknown;
  linkedErrorsIntegration: () => Integrations[number];
  dedupeIntegration: () => Integrations[number];
  breadcrumbsIntegration: (options: object) => Integrations[number];
};
type Core = {
  getIntegrationsToSetup: (options: {
    integrations: ReactNativeOptions['integrations'];
    defaultIntegrations: Integrations;
  }) => Integrations;
};

const requireFromTest = createRequire(import.meta.url);
const requireFromSentry = createRequire(requireFromTest.resolve('@sentry/react-native/package.json'));
const browser = requireFromSentry('@sentry/browser') as Browser;
const { getIntegrationsToSetup } = requireFromSentry('@sentry/core') as Core;

const bodies: string[] = [];
let client: InstanceType<Browser['BrowserClient']>;

/**
 * Stands in for `@sentry/react-native`, which can't load here: the client it's built on, set up with the options that
 * `sentry.ts` gives it. What the SDK makes of an error, what it drops, and in which order our hooks run, is the half
 * of a report that we didn't write.
 */
export const sentryInNode = {
  init(options: ReactNativeOptions) {
    // Of the ones the SDK brings itself, those that read or drop an error.
    const defaultIntegrations: Integrations = [
      browser.linkedErrorsIntegration(),
      browser.breadcrumbsIntegration({ dom: false, fetch: false, history: false, sentry: false, xhr: false }),
      browser.dedupeIntegration(),
      // On a phone it asks the phone, so what comes after it, `beforeSend` too, runs when the reporter is long done.
      { name: 'DeviceContext', processEvent: async (event) => event },
    ];
    client = new browser.BrowserClient({
      ...options,
      stackParser: browser.defaultStackParser,
      integrations: getIntegrationsToSetup({ integrations: options.integrations, defaultIntegrations }),
      transport: (transportOptions: object) =>
        browser.createTransport({ ...transportOptions, recordDroppedEvent: () => {} }, async ({ body }) => {
          bodies.push(String(body));
          return { statusCode: 200 };
        }),
    });
    browser.setCurrentClient(client);
    client.init();
  },
  withScope: browser.withScope,
  captureException: browser.captureException,
  addBreadcrumb: browser.addBreadcrumb,
  setTag: browser.setTag,
  setContext: browser.setContext,
};

/** What Sentry has got by now, since the last time it was asked. */
export async function eventsSent(): Promise<ErrorEvent[]> {
  await client.flush(1000);
  return bodies.splice(0).map((body) => JSON.parse(body.split('\n')[2]) as ErrorEvent);
}
