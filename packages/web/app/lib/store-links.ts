// www supplies its public App Store provider id to the shared, pure URL builder.
import {
  buildAppStoreUrl as buildSharedAppStoreUrl,
  buildStoreUrl as buildSharedStoreUrl,
  normalizeAppStoreProviderId,
  type StoreLinkInput as SharedStoreLinkInput,
  type StoreLinkStore,
} from '@boardsesh/store-links';
import type { GymQrMedium } from '@boardsesh/analytics';
import type { AppInstallPlacement } from './app-install-event';

export {
  APP_STORE_CAMPAIGN_TOKEN_MAX_LENGTH,
  GOOGLE_ADS_MEDIUM,
  GOOGLE_ADS_SOURCE,
  META_MEDIUM,
  META_SOURCE,
  REDDIT_ADS_MEDIUM,
  REDDIT_ADS_SOURCE,
  STORE_LINK_DEFAULT_CAMPAIGN,
  STORE_LINK_MEDIUM_QR,
  STORE_LINK_MEDIUM_WEB,
  STORE_LINK_SOURCE,
  appStoreCampaignToken,
  buildPlayStoreUrl,
  gymInstallCampaign,
  playStoreLinkId,
  resolveStoreLinkAttribution,
  storeLinkId,
} from '@boardsesh/store-links';
export type { StoreLinkAttribution, StoreLinkStore } from '@boardsesh/store-links';

export type StoreLinkInput = Omit<SharedStoreLinkInput, 'placement' | 'qrMedium' | 'appStoreProviderId'> & {
  placement: AppInstallPlacement;
  qrMedium?: GymQrMedium | null;
};

export function appStoreProviderId(): string | null {
  return normalizeAppStoreProviderId(process.env.NEXT_PUBLIC_APP_STORE_PROVIDER_ID);
}

export function buildAppStoreUrl(input: StoreLinkInput): string {
  return buildSharedAppStoreUrl({ ...input, appStoreProviderId: appStoreProviderId() });
}

export function buildStoreUrl(store: StoreLinkStore, input: StoreLinkInput): string {
  return buildSharedStoreUrl(store, { ...input, appStoreProviderId: appStoreProviderId() });
}
