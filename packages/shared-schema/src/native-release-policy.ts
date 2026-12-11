import type { MobileStorePlatform } from './mobile-store-release';

/** Private administrative metadata; public release advice never includes reason or actor. */
export type NativeReleasePolicy = {
  platform: MobileStorePlatform;
  nativeVersion: string;
  bad: boolean;
  firstFixedVersion: string | null;
  reason: string | null;
  setBy: string | null;
  createdAt: string;
  updatedAt: string;
};

export type SetNativeReleasePolicyInput = {
  platform: MobileStorePlatform;
  nativeVersion: string;
  bad: boolean;
  firstFixedVersion?: string | null;
  reason?: string | null;
};
