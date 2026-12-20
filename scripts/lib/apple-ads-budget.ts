import { money, row, validateConfig, type Row } from './apple-ads-config';

function basisPoints(value: unknown) {
  if (typeof value !== 'number' || value <= 0 || value > 100 || !/^\d+(\.\d{1,2})?$/.test(String(value))) {
    throw new Error('Use positive percentages up to 100 with at most two decimals');
  }
  return Math.round(value * 100);
}
function cents(value: unknown) {
  return Math.round(Number(money(value)) * 100);
}
function dollars(value: number) {
  if (value < 1) {
    throw new Error('Allocation below currency precision');
  }
  return (value / 100).toFixed(2);
}

// Resolve only inside the trusted job. Offline validation uses a synthetic cent per basis point.
export function resolveBudget(input: unknown, env?: Record<string, string | undefined>) {
  const copy = row(structuredClone(input));
  if (copy.version !== 3 || !Array.isArray(copy.campaigns)) {
    throw new Error('Expected percentage manifest v3');
  }
  const total = env ? cents(env.APPLE_ADS_DAILY_BUDGET_AUD) : 10000;
  const bid = env ? cents(env.APPLE_ADS_MAX_CPT_AUD) : 10000;
  const campaigns = copy.campaigns.map(row);
  const discovery = row(copy.discovery);
  const entries = [discovery, ...campaigns];
  const weights = entries.map((x) => basisPoints(x.budgetPercent));
  if (weights.reduce((a, b) => a + b, 0) !== 10000) {
    throw new Error('Budget shares must total 100% including paused campaigns');
  }
  // Largest remainder gives a deterministic cent allocation and never exceeds the private total.
  const parts = weights.map((w, i) => ({ i, amount: Math.floor((w * total) / 10000), remainder: (w * total) % 10000 }));
  const spare = total - parts.reduce((s, x) => s + x.amount, 0);
  const priority = [...parts].sort((a, b) => b.remainder - a.remainder || a.i - b.i);
  for (const part of priority.slice(0, spare)) {
    part.amount++;
  }
  for (const { i, amount } of parts) {
    const x = entries[i];
    if ('dailyBudget' in x) {
      throw new Error('Absolute campaign budgets are prohibited');
    }
    x.dailyBudget = dollars(amount);
  }
  for (const campaign of campaigns) {
    if (!Array.isArray(campaign.groups)) {
      throw new Error('Missing ad groups');
    }
    for (const g of campaign.groups.map(row)) {
      if ('maxCptBid' in g) {
        throw new Error('Absolute group bids are prohibited');
      }
      g.maxCptBid = dollars(Math.floor((bid * basisPoints(g.bidPercent)) / 10000));
    }
  }
  return validateConfig({ ...copy, version: 2 });
}

// Publish a narrow allowlist. Apple responses may carry nested monetary values.
export function publicReport(report: {
  action: string;
  changes: Row[];
  campaigns: Row[];
  groups: Row[];
  pending: string[];
}) {
  return {
    action: report.action,
    pending: report.pending,
    changes: report.changes.map(({ kind, operation, id, fields }) => ({
      kind,
      operation,
      id,
      fields: Object.keys(row(fields)),
    })),
    campaigns: report.campaigns.map(({ id, country, status, systemStatus, endTime, searchMatch, managed }) => ({
      id,
      country,
      status,
      systemStatus,
      endTime,
      searchMatch,
      managed,
    })),
    groups: report.groups.map(
      ({
        id,
        campaignId,
        country,
        target,
        status,
        systemStatus,
        productPageId,
        ready,
        fallbackRisk,
        searchMatch,
        ads,
      }) => ({
        id,
        campaignId,
        country,
        target,
        status,
        systemStatus,
        productPageId,
        ready,
        fallbackRisk,
        searchMatch,
        ads: Array.isArray(ads)
          ? ads
              .map(row)
              .map(
                ({
                  id,
                  creativeId,
                  status,
                  systemStatus,
                  systemStatusReasons,
                  creativeType,
                  productPageId,
                  fallbackRisk,
                }) => ({
                  id,
                  creativeId,
                  status,
                  systemStatus,
                  systemStatusReasons,
                  creativeType,
                  productPageId,
                  fallbackRisk,
                }),
              )
          : undefined,
      }),
    ),
  };
}
