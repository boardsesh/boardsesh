export type Row = Record<string, unknown>;
export interface GroupConfig {
  id?: number;
  adId?: number;
  creativeId?: number;
  target: string;
  maxCptBid: string;
  status: 'ENABLED' | 'PAUSED';
  keywords: string[];
}
export interface CampaignConfig {
  id?: number;
  endTime?: string;
  country: string;
  dailyBudget: string;
  status: 'ENABLED' | 'PAUSED';
  locale: string;
  groups: GroupConfig[];
}
export interface AdsConfig {
  version: number;
  adAccountId: number;
  appId: number;
  currency: string;
  namespace: string;
  discovery?: {
    campaignId: number;
    adGroupId: number;
    dailyBudget: string;
    status: 'ENABLED' | 'PAUSED';
    searchMatch: boolean;
    pausedExactKeywords: string[];
  };
  legacyCampaignIds: number[];
  campaigns: CampaignConfig[];
}
export function row(input: unknown): Row {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Invalid Apple Ads object');
  }
  return input as Row;
}
export function at(input: unknown, ...keys: string[]): unknown {
  return keys.reduce<unknown>(
    (current, key) => (current && typeof current === 'object' ? (current as Row)[key] : undefined),
    input,
  );
}
export function money(amount: unknown): string {
  if (typeof amount !== 'string' || !/^\d{1,6}(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0) {
    throw new Error('Money must be a positive decimal string');
  }
  return Number(amount).toFixed(2);
}
export function validateConfig(input: unknown): AdsConfig {
  const config = row(input) as unknown as AdsConfig;
  if (
    ![1, 2].includes(config.version) ||
    !Number.isSafeInteger(config.adAccountId) ||
    config.adAccountId <= 0 ||
    !Number.isSafeInteger(config.appId) ||
    config.appId <= 0 ||
    !/^[A-Z]{3}$/.test(config.currency) ||
    !/^[A-Za-z][A-Za-z0-9 ]{2,50}$/.test(config.namespace)
  ) {
    throw new Error('Invalid ads manifest identity');
  }
  if (
    !Array.isArray(config.legacyCampaignIds) ||
    config.legacyCampaignIds.some((identifier) => !Number.isSafeInteger(identifier) || identifier <= 0)
  ) {
    throw new Error('Invalid legacy campaign IDs');
  }
  if (!Array.isArray(config.campaigns) || config.campaigns.length === 0) {
    throw new Error('No campaigns configured');
  }
  const countries = new Set<string>();
  for (const campaign of config.campaigns) {
    if (
      !/^[A-Z]{2}$/.test(campaign.country) ||
      countries.has(campaign.country) ||
      !['ENABLED', 'PAUSED'].includes(campaign.status) ||
      typeof campaign.locale !== 'string'
    ) {
      throw new Error('Invalid or duplicate country campaign');
    }
    countries.add(campaign.country);
    money(campaign.dailyBudget);
    if (!Array.isArray(campaign.groups) || !campaign.groups.length) {
      throw new Error('Campaign needs groups');
    }
    const targets = new Set<string>();
    for (const group of campaign.groups) {
      if (
        !['kilter', 'tension', 'moonboard', 'spray'].includes(group.target) ||
        targets.has(group.target) ||
        !['ENABLED', 'PAUSED'].includes(group.status)
      ) {
        throw new Error('Invalid or duplicate board group');
      }
      targets.add(group.target);
      money(group.maxCptBid);
      if (
        !Array.isArray(group.keywords) ||
        !group.keywords.length ||
        group.keywords.some((term) => typeof term !== 'string' || term !== term.trim() || !term || term.length > 80) ||
        new Set(group.keywords.map((term) => term.toLowerCase())).size !== group.keywords.length
      ) {
        throw new Error('Invalid or duplicate keywords');
      }
    }
  }
  if (config.version === 2) {
    validateBindings(config);
  } else if (
    config.discovery ||
    config.campaigns.some((c) => c.id || c.endTime || c.groups.some((g) => g.id || g.adId || g.creativeId))
  ) {
    throw new Error('Bindings require version 2');
  }
  return config;
}
export function campaignName(config: AdsConfig, campaign: CampaignConfig) {
  return `${config.namespace} ${campaign.country} Search Results`;
}
export function groupName(group: GroupConfig) {
  return `${group.target} Exact`;
}

function validateBindings(config: AdsConfig) {
  const d = config.discovery;
  if (
    config.adAccountId !== 21374740 ||
    config.appId !== 6761350784 ||
    config.currency !== 'AUD' ||
    config.namespace !== 'Boardsesh Managed' ||
    config.legacyCampaignIds.length !== 1 ||
    config.legacyCampaignIds[0] !== 2143695506 ||
    !d ||
    d.campaignId !== 2144850955 ||
    d.adGroupId !== 2151728892 ||
    !['ENABLED', 'PAUSED'].includes(d.status) ||
    typeof d.searchMatch !== 'boolean' ||
    !Array.isArray(d.pausedExactKeywords) ||
    JSON.stringify([...d.pausedExactKeywords].sort()) !==
      JSON.stringify(['kilter', 'moonboard', 'spray wall', 'tension'])
  ) {
    throw new Error('Invalid Boardsesh campaign bindings');
  }
  money(d.dailyBudget);
  const ids = new Set<number>([...config.legacyCampaignIds, d.campaignId, d.adGroupId]);
  function reserve(id?: number) {
    if (!id || !Number.isSafeInteger(id) || id < 1 || ids.has(id)) {
      throw new Error('Missing or duplicate Apple Ads binding');
    }
    ids.add(id);
  }
  for (const c of config.campaigns) {
    reserve(c.id);
    if (!c.endTime || !Number.isFinite(Date.parse(c.endTime)) || new Date(c.endTime).toISOString() !== c.endTime) {
      throw new Error('Expected UTC campaign expiry with milliseconds');
    }
    for (const g of c.groups) {
      reserve(g.id);
      reserve(g.adId);
      if (!g.creativeId || !Number.isSafeInteger(g.creativeId) || g.creativeId < 1) {
        throw new Error('Missing creative binding');
      }
    }
  }
}
