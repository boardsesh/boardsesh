import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { PARTNER_WEBHOOK_VERIFICATION_PENDING } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { createApp, createUser } from '../auth/partner/__tests__/revocation-fixtures';
import { PartnerRegistrationError } from '../auth/partner/registration-rules';
import type { PartnerDatabase } from '../auth/partner/tables';
import { updateOwnedWebhook, WEBHOOK_HOST_UNUSABLE_MESSAGE } from '../services/partner-webhooks/settings';
import type { WebhookResolver } from '../services/partner-webhooks/transport';

const signIn = () => ({ authenticatedAtMs: Date.now(), linkGuarded: true });

async function refusal(resolve: WebhookResolver, url = 'https://hooks.internal.example/events') {
  const owner = await createUser('webhook-settings-owner');
  const clientId = await createApp(owner);
  const error = await updateOwnedWebhook(
    db as unknown as PartnerDatabase,
    owner,
    { clientId, url, enabled: true, events: ['workout.completed'] },
    signIn(),
    { resolve },
  ).then(
    () => null,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(PartnerRegistrationError);
  const { reason, message } = error as PartnerRegistrationError;
  return { reason, message };
}

describe('webhook URL checks', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('answers a name that resolves privately exactly like one that does not resolve', async () => {
    const privateName = await refusal(async () => [{ address: '10.20.30.40', family: 4 }]);
    const missingName = await refusal(async () => {
      throw Object.assign(new Error('getaddrinfo ENOTFOUND hooks.internal.example'), { code: 'ENOTFOUND' });
    });
    const loopbackName = await refusal(async () => [{ address: '::1', family: 6 }]);
    expect(privateName).toEqual({ reason: 'invalid_input', message: WEBHOOK_HOST_UNUSABLE_MESSAGE });
    expect(missingName).toEqual(privateName);
    expect(loopbackName).toEqual(privateName);
  });

  it('still names a URL that is not public HTTPS on port 443 without asking DNS', async () => {
    let asked = false;
    const answer = await refusal(async () => {
      asked = true;
      return [{ address: '93.184.216.34', family: 4 }];
    }, 'http://hooks.example.com/events');
    expect(answer).toEqual({ reason: 'invalid_input', message: 'Webhook URLs must use public HTTPS on port 443.' });
    expect(asked).toBe(false);
  });

  it('saves a name that resolves publicly, then waits for its verification delivery', async () => {
    vi.stubEnv('PARTNER_OAUTH_SECRETS', '1:partner-webhook-settings-test-secret-of-32-bytes-plus');
    const owner = await createUser('webhook-settings-owner');
    const clientId = await createApp(owner);
    const saved = await updateOwnedWebhook(
      db as unknown as PartnerDatabase,
      owner,
      { clientId, url: 'https://hooks.example.com/events', enabled: true, events: ['workout.completed'] },
      signIn(),
      { resolve: async () => [{ address: '93.184.216.34', family: 4 }] },
    );
    expect(saved.settings).toMatchObject({ enabled: false, disabledReason: PARTNER_WEBHOOK_VERIFICATION_PENDING });
    expect(saved.secret).toEqual(expect.any(String));
  });
});
