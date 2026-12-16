import { at, type AdsConfig, type Row } from './apple-ads-config';
import type { AdsClient } from './apple-ads';

export async function discoveryState(config: AdsConfig, inventory: Row[], client: AdsClient) {
  const d = config.discovery;
  if (!d) {
    return;
  }
  const campaign = inventory.find((x) => x.id === d.campaignId);
  const excluded = inventory.find((x) => x.id === config.legacyCampaignIds[0]);
  if (
    !campaign ||
    campaign.adAccountId !== config.adAccountId ||
    campaign.name !== 'First campaign' ||
    campaign.endTime ||
    campaign.promotedObjectType !== 'APPSTORE_APP' ||
    campaign.billingEvent !== 'TAPS' ||
    at(campaign, 'dailyBudget', 'value', 'currency') !== config.currency ||
    (Array.isArray(campaign.sharedBudgets) && campaign.sharedBudgets.length) ||
    JSON.stringify(at(campaign, 'targeting', 'supplyPlacement', 'include')) !== '["APPSTORE_SEARCH_RESULTS"]' ||
    JSON.stringify([...((at(campaign, 'targeting', 'countryOrRegion', 'include') as string[]) ?? [])].sort()) !==
      '["AU","ES","US"]' ||
    excluded?.status !== 'PAUSED'
  ) {
    throw new Error('Unexpected discovery or excluded campaign state');
  }
  const groups = (await client.list('adgroups', { campaignId: d.campaignId })).filter((g) => !g.deleted);
  const group = groups[0];
  if (
    groups.length !== 1 ||
    group.id !== d.adGroupId ||
    group.campaignId !== campaign.id ||
    group.status !== 'ENABLED'
  ) {
    throw new Error('Unexpected discovery group');
  }
  const keywords = await client.list('keywords', { adGroupId: d.adGroupId });
  for (const term of d.pausedExactKeywords) {
    const matches = keywords.filter(
      (k) => !k.deleted && k.matchType === 'EXACT' && String(k.text).toLowerCase() === term,
    );
    if (matches.length !== 1 || matches[0].status !== 'PAUSED') {
      throw new Error('Check migrated discovery keyword: ' + term);
    }
  }
  return { campaign, group, settings: d };
}

// Apple returns timestamps without a zone on read. The API stores these in UTC.
export function instant(value: unknown) {
  const s = String(value);
  return Date.parse(/(Z|[+-]\d\d:\d\d)$/.test(s) ? s : s + 'Z');
}

export function readyForActivation(ad: Row, creative: Row): boolean {
  if (
    ad.status !== 'ENABLED' ||
    (at(creative, 'eligibility', 'status') !== 'ELIGIBLE' &&
      !(creative.eligibility == null && ad.systemStatus === 'RUNNING')) ||
    (Array.isArray(ad.systemStatusLimitingReasons) && ad.systemStatusLimitingReasons.length > 0) ||
    creative.systemStatus !== 'VALID'
  ) {
    return false;
  }
  const reasons = ad.systemStatusReasons;
  if (ad.systemStatus === 'RUNNING') {
    return reasons == null || (Array.isArray(reasons) && reasons.length === 0);
  }
  return (
    ad.systemStatus === 'NOT_RUNNING' &&
    Array.isArray(reasons) &&
    reasons.length > 0 &&
    reasons.every((reason) => reason === 'PAUSED_BY_USER')
  );
}

export function checkCreative(creative: Row, appId: number, page: Row) {
  if (
    creative.creativeType !== 'CUSTOM_PRODUCT_PAGE' ||
    String(at(creative, 'destination', 'parameters', 'adamId')) !== String(appId) ||
    at(creative, 'destination', 'parameters', 'productPageId') !== String(page.id)
  ) {
    throw new Error('Creative identity does not match configured CPP');
  }
}

export function subset(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(expected)) {
    return JSON.stringify(actual) === JSON.stringify(expected);
  }
  if (expected && typeof expected === 'object') {
    return Object.entries(expected).every(([key, entry]) =>
      key === 'endTime' ? instant(at(actual, key)) === instant(entry) : subset(at(actual, key), entry),
    );
  }
  if (
    typeof actual === 'string' &&
    typeof expected === 'string' &&
    /^\d+(\.\d+)?$/.test(actual) &&
    /^\d+(\.\d+)?$/.test(expected)
  ) {
    return Number(actual) === Number(expected);
  }
  return actual === expected;
}
export function snapshot(resource: Row) {
  return JSON.stringify(resource);
}
