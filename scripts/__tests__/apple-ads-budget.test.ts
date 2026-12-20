import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vite-plus/test';
import { resolveBudget, publicReport } from '../lib/apple-ads-budget';

function manifest() {
  const m = JSON.parse(readFileSync('app-stores/apple/ads.json', 'utf8'));
  m.discovery.budgetPercent = 20;
  for (const c of m.campaigns) {
    c.budgetPercent = 20;
    for (const g of c.groups) {
      g.bidPercent = 50;
    }
  }
  return m;
}
const env = { APPLE_ADS_DAILY_BUDGET_AUD: '81.02', APPLE_ADS_MAX_CPT_AUD: '3.79' };
describe('private Apple Ads allocation', () => {
  it('keeps the exact total with deterministic cent rounding and floors bids', () => {
    const m = manifest();
    const c = resolveBudget(m, env);
    expect(c.discovery!.dailyBudget).toBe('16.21');
    expect(c.campaigns.map((x) => x.dailyBudget)).toEqual(['16.21', '16.20', '16.20', '16.20']);
    expect(c.campaigns[0].groups[0].maxCptBid).toBe('1.89');
    expect(JSON.stringify(m)).not.toContain('dailyBudget');
  });
  it('does not redistribute a paused share', () => {
    const m = manifest();
    m.discovery.status = 'PAUSED';
    expect(resolveBudget(m, env).campaigns[0].dailyBudget).toBe('16.21');
  });
  it.each([0, -1, 0.001, 101, '33', null])('rejects an invalid share %s', (value) => {
    const m = manifest();
    m.campaigns[0].budgetPercent = value;
    expect(() => resolveBudget(m)).toThrow();
  });
  it('rejects underallocation, overbidding, raw bids, and missing secrets', () => {
    const m = manifest();
    expect(() => resolveBudget(m, {})).toThrow();
    m.discovery.budgetPercent = 18;
    expect(() => resolveBudget(m)).toThrow('100%');
    m.discovery.budgetPercent = 20;
    m.campaigns[0].groups[0].bidPercent = 101;
    expect(() => resolveBudget(m)).toThrow();
    m.campaigns[0].groups[0].maxCptBid = '4';
    expect(() => resolveBudget(m)).toThrow('Absolute');
    m.discovery.dailyBudget = '3';
    expect(() => resolveBudget(m)).toThrow('Absolute');
  });
  it('only publishes names of changed fields and nonfinancial audit data', () => {
    const amount = '876.54';
    const report = publicReport({
      action: 'plan',
      pending: [],
      campaigns: [{ id: 12, dailyBudget: { value: { amount } } }],
      changes: [{ kind: 'campaign', fields: { dailyBudget: amount, bidStrategy: { bid: { amount } } } }],
      groups: [{ bid: { amount }, ads: [{ creativeId: 42, eligibility: { amount } }] }],
    });
    expect(JSON.stringify(report)).not.toContain(amount);
    expect(report.changes[0].fields).toEqual(['dailyBudget', 'bidStrategy']);
    expect(report.groups[0].ads?.[0].creativeId).toBe(42);
  });
});
