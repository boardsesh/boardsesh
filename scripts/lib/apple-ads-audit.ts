import { readyForActivation } from './apple-ads-bindings';
import { at, type AdsConfig, type Row } from './apple-ads-config';
import type { AdsClient, AdsReport } from './apple-ads';
export async function auditAds(config: AdsConfig, client: AdsClient, inventory: Row[], report: AdsReport) {
  const creatives = await client.list('creatives');
  for (const campaign of inventory) {
    report.campaigns.push({
      id: campaign.id,
      name: campaign.name,
      status: campaign.status,
      systemStatus: campaign.systemStatus,
      dailyBudget: campaign.dailyBudget,
      endTime: campaign.endTime,
      managed: !config.legacyCampaignIds.includes(Number(campaign.id)),
    });
    for (const group of await client.list('adgroups', { campaignId: Number(campaign.id) })) {
      const ads = await client.list('ads', { adGroupId: Number(group.id) });
      report.groups.push({
        id: group.id,
        searchMatch: group.automatedKeywordsOptIn,
        bid: group.bidStrategy,
        name: group.name,
        campaignId: campaign.id,
        status: group.status,
        systemStatus: group.systemStatus,
        ads: ads.map((ad) => {
          const creative = creatives.find((candidate) => String(candidate.id) === String(ad.creativeId));
          return {
            id: ad.id,
            creativeId: ad.creativeId,
            name: ad.name,
            status: ad.status,
            systemStatus: ad.systemStatus,
            systemStatusReasons: ad.systemStatusReasons,
            creativeType: creative?.creativeType,
            productPageId: at(creative, 'destination', 'parameters', 'productPageId'),
            eligibility: creative?.eligibility,
            fallbackRisk:
              creative?.creativeType !== 'CUSTOM_PRODUCT_PAGE' ||
              ad.systemStatus !== 'RUNNING' ||
              !readyForActivation(ad, creative),
          };
        }),
      });
    }
  }
  return report;
}
