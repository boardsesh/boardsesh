import { validateConfig } from '../../lib/apple-ads';
export function boundFixture() {
  const markets = [
    ['US', '12', 'en-US'],
    ['AU', '8', 'en-AU'],
    ['CA', '4', 'en-CA'],
    ['DE', '4', 'de-DE'],
  ];
  return validateConfig({
    version: 2,
    appId: 6761350784,
    adAccountId: 21374740,
    currency: 'AUD',
    namespace: 'Boardsesh Managed',
    legacyCampaignIds: [2143695506],
    discovery: {
      campaignId: 2144850955,
      adGroupId: 2151728892,
      dailyBudget: '9',
      status: 'ENABLED',
      searchMatch: true,
      pausedExactKeywords: ['kilter', 'moonboard', 'spray wall', 'tension'],
    },
    campaigns: markets.map(([country, dailyBudget, locale], i) => ({
      country,
      dailyBudget,
      locale,
      id: 1000 + i,
      status: 'ENABLED',
      endTime: '2099-12-30T08:00:00.000Z',
      groups: ['kilter', 'tension', 'moonboard', 'spray'].map((target, j) => ({
        target,
        keywords: [target],
        status: 'ENABLED',
        maxCptBid: '0.75',
        id: 2000 + i * 10 + j,
        adId: 3000 + i * 10 + j,
        creativeId: 4000 + j,
      })),
    })),
  });
}
