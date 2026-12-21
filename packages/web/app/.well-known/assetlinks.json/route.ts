/// <reference types="node" />
import { getCertFingerprints } from '@boardsesh/shared-schema/app-links';

// SHA-256 of mobile/android/app/debug.keystore. Public by design — every
// contributor and CI signs debug builds with this keystore so the .debug
// applicationId package is App-Links-verified for boardsesh.com. Without
// verification, the system falls back to the production package and deep
// links silently route to the wrong build during local testing.
const DEBUG_CERT_FINGERPRINT =
  '8B:CE:59:43:BA:61:03:F3:FD:11:08:33:56:86:03:7E:C1:F4:9A:6A:8A:78:CA:E5:76:FC:D6:14:84:A5:C7:28';

export function GET(): Response {
  const assetLinks = [
    {
      relation: ['delegate_permission/common.handle_all_urls', 'delegate_permission/common.get_login_creds'],
      target: {
        namespace: 'android_app',
        package_name: 'com.boardsesh.app',
        sha256_cert_fingerprints: getCertFingerprints(process.env.ANDROID_APP_LINK_CERT_FINGERPRINTS),
      },
    },
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: 'com.boardsesh.app.debug',
        sha256_cert_fingerprints: [DEBUG_CERT_FINGERPRINT],
      },
    },
  ];

  return new Response(JSON.stringify(assetLinks), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
