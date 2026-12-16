import { boundFixture } from './fixtures/apple-ads';
import { describe, it, expect } from 'vite-plus/test';
import {
  validateConfig,
  reconcile,
  campaignName,
  groupName,
  type AdsClient,
  type Kind,
  type Row,
} from '../lib/apple-ads';

function fixture() {
  const config = boundFixture();
  const references: Record<string, string> = {};
  const data: Record<Kind, Row[]> = {
    campaigns: [],
    adgroups: [],
    ads: [],
    creatives: [],
    keywords: [],
    pages: [],
    locales: [],
    eligibilities: [],
  };
  const changes: Row[] = [];
  const bid = { amount: '0.75', currency: 'AUD' };
  const account = {
    adAccountId: config.adAccountId,
    promotedObjectType: 'APPSTORE_APP',
    promotedObjectId: String(config.appId),
    billingEvent: 'TAPS',
  };
  const targeting = (...countries: string[]) => ({
    countryOrRegion: { include: countries },
    supplyPlacement: { include: ['APPSTORE_SEARCH_RESULTS'] },
  });
  const budget = (v: string) => ({ value: { amount: String(Number(v)), currency: 'AUD' } });
  const d = config.discovery!;
  data.campaigns.push(
    {
      ...account,
      id: d.campaignId,
      name: 'First campaign',
      status: 'ENABLED',
      targeting: targeting('AU', 'US', 'ES'),
      dailyBudget: budget('9'),
    },
    { ...account, id: 2143695506, status: 'PAUSED' },
  );
  data.adgroups.push({ id: d.adGroupId, campaignId: d.campaignId, automatedKeywordsOptIn: true, status: 'ENABLED' });
  for (const text of d.pausedExactKeywords) {
    data.keywords.push({ adGroupId: d.adGroupId, text, matchType: 'EXACT', status: 'PAUSED' });
  }
  for (const c of config.campaigns) {
    c.endTime = '2099-12-30T08:00:00.000Z';
    const strategy = { bidStrategyType: 'MANUAL_CPT', bidStrategyGoal: 'TAP' };
    data.campaigns.push({
      ...account,
      id: c.id,
      name: campaignName(config, c),
      status: 'ENABLED',
      targeting: targeting(c.country),
      bidStrategy: strategy,
      dailyBudget: budget(c.dailyBudget),
      endTime: c.endTime.slice(0, -1),
    });
    data.eligibilities.push({
      adamId: config.appId,
      state: 'ELIGIBLE',
      countryOrRegion: c.country,
      supplySource: 'APPSTORE',
      supplyPlacement: 'APPSTORE_SEARCH_RESULTS',
      deviceClass: 'IPHONE',
    });
    for (const g of c.groups) {
      const page = 'page-' + g.target;
      if (!references[g.target]) {
        references[g.target] = 'Boardsesh ' + g.target;
        data.pages.push({ adamId: config.appId, id: page, name: references[g.target], state: 'VISIBLE' });
        data.creatives.push({
          id: g.creativeId,
          name: 'Apple-generated ' + g.target,
          creativeType: 'CUSTOM_PRODUCT_PAGE',
          systemStatus: 'VALID',
          destination: { parameters: { adamId: String(config.appId), productPageId: page } },
        });
      }
      data.locales.push({
        productPageId: page,
        adamId: config.appId,
        languageCode: c.locale,
        deviceClasses: ['IPHONE'],
        assetsByDevice: { iphone_6_7: { assets: [{}] } },
      });
      data.adgroups.push({
        id: g.id,
        campaignId: c.id,
        name: groupName(g),
        status: 'ENABLED',
        pricingModel: 'CPT',
        automatedKeywordsOptIn: false,
        bidStrategy: { ...strategy, bid },
        targeting: { deviceClass: { include: ['IPHONE'] } },
      });
      data.ads.push({
        id: g.adId,
        creativeId: g.creativeId,
        adGroupId: g.id,
        name: groupName(g) + ' ' + page,
        status: 'ENABLED',
        systemStatus: 'RUNNING',
        systemStatusReasons: [],
      });
      for (const text of g.keywords) {
        data.keywords.push({
          id: 100 + data.keywords.length,
          adGroupId: g.id,
          text,
          matchType: 'EXACT',
          status: 'ENABLED',
          bid,
        });
      }
    }
  }
  const client: AdsClient = {
    async account() {
      return { id: config.adAccountId, currency: 'AUD' };
    },
    async list(k, f = {}) {
      return structuredClone(data[k].filter((r) => Object.entries(f).every(([key, value]) => r[key] === value)));
    },
    async create() {
      throw Error('Unexpected create');
    },
    async update(k, id, payload) {
      const record = data[k].find((r) => String(r.id) === id)!;
      changes.push({ id, ...payload });
      Object.assign(record, payload);
      return structuredClone(record);
    },
  };
  return {
    config,
    data,
    changes,
    run: (action: 'plan' | 'apply' | 'audit' = 'apply') => reconcile(config, references, client, action),
  };
}
describe('bound Apple Ads campaigns', () => {
  it('keeps the initial portfolio within budget and tolerates Apple timestamps, creative names and missing eligibility on running ads', async () => {
    const { changes, run } = fixture();

    const plan = await run('plan');
    expect(plan.changes).toEqual([]);
    expect(plan.pending).toEqual([]);
    expect(plan.groups).toHaveLength(16);
    await run();
    expect(changes).toEqual([]);
  });
  it('moves funds only after decreasing the donor budget and applies an extension once', async () => {
    const { config, changes, run } = fixture();
    config.discovery!.dailyBudget = '11.00';
    config.campaigns[0].dailyBudget = '10.00';
    config.campaigns[1].endTime = '2100-01-03T00:00:00.000Z';
    const preview = await run('plan');
    expect(changes).toHaveLength(0);
    expect(preview.changes).toHaveLength(3);
    await run();
    expect(changes.map((x) => x.id)).toEqual([
      String(config.campaigns[0].id),
      '2144850955',
      String(config.campaigns[1].id),
    ]);
    expect((await run()).changes).toEqual([]);
  });
  it('leaves expired tests alone', async () => {
    const { config, data, run, changes } = fixture();
    config.campaigns[0].endTime = '2020-01-01T00:00:00.000Z';
    data.campaigns[2].endTime = config.campaigns[0].endTime;
    expect((await run()).campaigns[0].status).toBe('EXPIRED');
    expect(changes).toHaveLength(0);
  });
  it.each(['campaigns', 'adgroups', 'ads', 'creatives'] as Kind[])(
    'fails before writes for an incorrect %s ID',
    async (k) => {
      const { config, data, run, changes } = fixture();
      config.discovery!.dailyBudget = '2.00';
      data[k].at(-1)!.id = 123;
      await expect(run()).rejects.toThrow();
      expect(changes).toHaveLength(0);
    },
  );
  it('refuses an enabled migrated keyword', async () => {
    const { data, run } = fixture();
    data.keywords[0].status = 'ENABLED';
    await expect(run()).rejects.toThrow('migrated');
  });
  it('respects an explicit blocker even for a running ad', async () => {
    const { data, run } = fixture();
    data.creatives[0].eligibility = { status: 'INELIGIBLE' };
    expect((await run('plan')).pending).toHaveLength(4);
  });

  it('checks for blockers in the audit too', async () => {
    const { data, run } = fixture();
    data.ads[0].systemStatusLimitingReasons = ['LIMITED'];
    const audit = await run('audit');
    const group = audit.groups.find((r) => r.id === data.ads[0].adGroupId)!;
    expect(group.ads).toMatchObject([{ fallbackRisk: true }]);
  });
  it('blocks removal of the migrated keyword safeguards', () => {
    const { config } = fixture();
    config.discovery!.pausedExactKeywords = [];
    expect(() => validateConfig(config)).toThrow('bindings');
  });
  it('holds expired campaigns paused until their child updates succeed', async () => {
    const { config, data, run, changes } = fixture();
    data.campaigns[2].endTime = '2020-01-01T00:00:00.000';
    config.campaigns[0].groups[0].keywords.push('new keyword');
    await expect(run()).rejects.toThrow('Unexpected create');
    expect(changes[0].status).toBe('PAUSED');
    expect(changes[1].endTime).toBe(config.campaigns[0].endTime);
    expect(data.campaigns[2].status).toBe('PAUSED');
    config.campaigns[0].groups[0].keywords.pop();
    await run();
    expect(changes.at(-1)?.status).toBe('ENABLED');
  });
});
