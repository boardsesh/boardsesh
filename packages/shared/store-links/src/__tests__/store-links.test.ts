import { describe, expect, it } from 'vitest';
import { buildStoreUrl, normalizeAppStoreProviderId, resolveStoreLinkAttribution } from '../index';

describe('shared store links', () => {
  it.each(['help', 'help-spray'])('preserves the %s link id in both stores', (placement) => {
    const playUrl = new URL(buildStoreUrl('android', { placement }));
    const referrer = new URLSearchParams(playUrl.searchParams.get('referrer') ?? '');
    expect(referrer.get('utm_content')).toBe(placement);
    expect(playUrl.searchParams.get('utm_content')).toBe(placement);
    expect(new URL(buildStoreUrl('ios', { placement })).searchParams.get('ct')).toBe(placement);
  });

  it('accepts the host App Store provider without reading platform environment', () => {
    const appStoreUrl = new URL(buildStoreUrl('ios', { placement: 'help', appStoreProviderId: ' 1234 ' }));
    expect(appStoreUrl.searchParams.get('pt')).toBe('1234');
    expect(normalizeAppStoreProviderId('invalid')).toBeNull();
    expect(new URL(buildStoreUrl('ios', { placement: 'help' })).searchParams.has('pt')).toBe(false);
  });

  it('keeps inbound tags and refuses a reserved Play medium', () => {
    expect(
      resolveStoreLinkAttribution({
        placement: 'help',
        inbound: { utm_source: 'newsletter', utm_medium: 'organic', utm_campaign: 'crew' },
      }),
    ).toMatchObject({ source: 'newsletter', medium: 'web', campaign: 'crew', content: 'help' });
  });
});
