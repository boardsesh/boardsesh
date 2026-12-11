/**
 * `disabledReason` of an endpoint that is saved but switched off until it
 * answers a signed `webhook.verification` delivery with a 2xx.
 */
export const PARTNER_WEBHOOK_VERIFICATION_PENDING = 'verification_pending';

export interface PartnerWebhookSettings {
  clientId: string;
  url: string;
  events: string[];
  enabled: boolean;
  /** `endpoint_gone`, `three_days_failing`, `verification_pending`, or null. */
  disabledReason: string | null;
  previousSecretExpiresAt: string | null;
}
export interface PartnerWebhookCredentials {
  settings: PartnerWebhookSettings;
  secret: string | null;
}
export interface PartnerWebhookDelivery {
  id: string;
  event: string;
  status: string;
  attempts: number;
  lastStatusCode: number | null;
  lastError: string | null;
  createdAt: string;
  deliveredAt: string | null;
}
export interface UpdatePartnerWebhookInput {
  clientId: string;
  url: string;
  events: string[];
  enabled: boolean;
}
