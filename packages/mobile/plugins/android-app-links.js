// One Android App Link prefix per board name, so a shared climb or list link
// (https://www.boardsesh.com/{board}/{layout}/{size}/{sets}/{angle}/view/{climb})
// opens the app. The trailing slash keeps a prefix to whole path segments:
// '/spray/' must not claim '/spray-walls'. Never collapse these into a catch-all
// '/': that pulled /api/auth/callback/google out of Chrome Custom Tabs and broke
// Google sign-in (#1797).
//
// Hardcoded rather than imported from SUPPORTED_BOARDS: this file is evaluated
// by Expo's config loader, EAS and the fingerprint tooling, which do not all
// resolve TypeScript-source workspace packages. Runtime imports use Node builtins
// and local JavaScript. scripts/mobile-ci-env-parity.test.ts fails when the
// two lists differ, so a tenth board cannot ship without its prefix.
const ANDROID_BOARD_LINK_PREFIXES = [
  '/kilter/',
  '/tension/',
  '/moonboard/',
  '/decoy/',
  '/touchstone/',
  '/grasshopper/',
  '/soill/',
  '/woods/',
  '/spray/',
];

// The web app keeps a non-default locale in the path, so a climber on the
// Spanish site copies https://www.boardsesh.com/es/kilter/.../view/{climb}.
// app/+not-found.tsx already strips that segment and retries, which is how iOS
// opens these links; Android has to claim each one by name. Board links only:
// the retry drops the query string, and an unlisted wall's /b/ link needs its
// ?wall= to open. Hardcoded for the same reason as the board list above, and
// held to SUPPORTED_LOCALES minus the default by the same parity test.
const ANDROID_LINK_LOCALE_SEGMENTS = ['es', 'fr', 'de', 'it', 'zh-CN'];

const ANDROID_LOCALISED_BOARD_LINK_PREFIXES = ANDROID_LINK_LOCALE_SEGMENTS.flatMap((locale) =>
  ANDROID_BOARD_LINK_PREFIXES.map((boardPrefix) => `/${locale}${boardPrefix}`),
);

// Shared playlist links, https://www.boardsesh.com/playlists/{uuid}, and the same
// under each locale. Detail pages only: the app has no screen for the bare
// /playlists directory, so the trailing slash keeps it in the browser. The
// locale forms reach app/playlists/[playlist_uuid].tsx through the same
// +not-found locale strip as board links. That retry drops the query string, so
// the laptop QR's ?src=qr&medium=desktop is lost; the app never reads it, and
// the playlist still opens (iOS already behaves this way).
const ANDROID_PLAYLIST_LINK_PREFIXES = [
  '/playlists/',
  ...ANDROID_LINK_LOCALE_SEGMENTS.map((locale) => `/${locale}/playlists/`),
];

// Both hosts must serve /.well-known/assetlinks.json directly before release.
// Android 11 and older fail verification for every host if one fails.
// Leave boardsesh.com out because it redirects to www. iOS retains that
// association since Apple's CDN follows the redirect.
// www keeps board and climb links (including /b/... with ?wall= for
// unlisted walls), join, workouts, playlists and legacy preview links.
// The preview ingress remains for old shared links; +native-intent maps it
// to What's New, where xprem's marker is the only branch picker.

/** @returns {NonNullable<NonNullable<import('expo/config').ExpoConfig['android']>['intentFilters']>} */
function androidAppLinkFilters() {
  return [
    {
      action: 'VIEW',
      autoVerify: true,
      data: [
        { scheme: 'https', host: 'www.boardsesh.com', pathPrefix: '/join' },
        { scheme: 'https', host: 'www.boardsesh.com', pathPrefix: '/w/' },
        { scheme: 'https', host: 'www.boardsesh.com', pathPrefix: '/preview' },
        { scheme: 'https', host: 'www.boardsesh.com', pathPrefix: '/b/' },
        // Personal invitations. +native-intent saves the name and opens Referrals.
        { scheme: 'https', host: 'www.boardsesh.com', pathPrefix: '/r/' },
        ...[
          ...ANDROID_PLAYLIST_LINK_PREFIXES,
          ...ANDROID_BOARD_LINK_PREFIXES,
          ...ANDROID_LOCALISED_BOARD_LINK_PREFIXES,
        ].map((pathPrefix) => ({ scheme: 'https', host: 'www.boardsesh.com', pathPrefix })),
      ],
      category: ['BROWSABLE', 'DEFAULT'],
    },
    {
      // Separate filter: Android combines every host with every path in a filter.
      // `r` is a personal invitation, the rest are SHORT_LINK_PREFIXES.
      action: 'VIEW',
      autoVerify: true,
      data: ['c', 'p', 'u', 't', 's', 'g', 'b', 'r'].map((prefix) => ({
        scheme: 'https',
        host: 'bse.sh',
        pathPrefix: `/${prefix}/`,
      })),
      category: ['BROWSABLE', 'DEFAULT'],
    },
    {
      action: 'VIEW',
      autoVerify: true,
      data: [{ scheme: 'https', host: 'www.boardsesh.com', pathPrefix: '/auth/reset-password' }],
      category: ['BROWSABLE', 'DEFAULT'],
    },
  ];
}

module.exports = {
  ANDROID_BOARD_LINK_PREFIXES,
  ANDROID_LINK_LOCALE_SEGMENTS,
  ANDROID_LOCALISED_BOARD_LINK_PREFIXES,
  ANDROID_PLAYLIST_LINK_PREFIXES,
  androidAppLinkFilters,
};
