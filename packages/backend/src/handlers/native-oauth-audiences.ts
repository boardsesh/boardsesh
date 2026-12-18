/**
 * The configured Google OAuth client IDs. Any of the iOS / Android / Web
 * client IDs is an accepted `aud` because @react-native-google-signin issues
 * ID tokens whose audience is the *webClientId*, while a raw native flow can
 * produce a platform-client audience.
 */
export function getGoogleAudiences(): string[] {
  return [
    process.env.GOOGLE_IOS_CLIENT_ID,
    process.env.GOOGLE_IOS_DEV_CLIENT_ID,
    process.env.GOOGLE_ANDROID_CLIENT_ID,
    process.env.GOOGLE_WEB_CLIENT_ID,
  ].filter((clientId): clientId is string => typeof clientId === 'string' && clientId.length > 0);
}

// Only the separately configured internal build may share the production Apple identity.
export function getAppleAudiences(productionBundleId: string): string[] {
  const devBundleId = process.env.APPLE_DEV_BUNDLE_ID;
  return devBundleId === 'com.boardsesh.app.dev' ? [productionBundleId, devBundleId] : [productionBundleId];
}
