// Native Google Sign-In registers the reversed iOS OAuth client id as a
// CFBundleURLScheme so its account-picker redirect lands back in the app.
// Prefer an explicit override; otherwise derive it from the iOS client id.
// Returns null when neither is set (Apple-only dev builds) so `expo prebuild`
// stays valid without Google credentials — the real EAS build supplies them.
/** @param {boolean} isIosDevVariant */
function resolveGoogleIosUrlScheme(isIosDevVariant) {
  const explicit = isIosDevVariant
    ? process.env.EXPO_PUBLIC_GOOGLE_IOS_DEV_URL_SCHEME
    : process.env.EXPO_PUBLIC_GOOGLE_IOS_URL_SCHEME;
  if (explicit && explicit.length > 0) {
    return explicit;
  }
  const iosClientId = isIosDevVariant
    ? process.env.EXPO_PUBLIC_GOOGLE_IOS_DEV_CLIENT_ID
    : process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
  if (!iosClientId) {
    return null;
  }
  // 1234-abc.apps.googleusercontent.com → com.googleusercontent.apps.1234-abc
  const match = iosClientId.match(/^(.+)\.apps\.googleusercontent\.com$/);
  return match ? `com.googleusercontent.apps.${match[1]}` : null;
}

module.exports = { resolveGoogleIosUrlScheme };
