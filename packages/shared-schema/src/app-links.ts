// Public signing identities shared by the website and bse.sh. Each host
// grants its own set of paths and relations.
export const APPLE_APP_ID = '9L3HKPZBH3.com.boardsesh.app';

const DEFAULT_CERT_FINGERPRINTS: string[] = [
  '54:4A:D4:37:19:27:8F:D2:35:BB:21:49:B2:EC:DA:19:AA:68:EF:99:82:AC:91:75:19:52:9A:D7:8D:12:7E:4D',
  'F4:CC:2A:4D:4B:88:02:75:B0:B8:E1:7E:77:E6:C3:6E:23:DB:80:F1:98:1F:1C:42:4E:F8:8C:D5:E0:33:7D:65',
];

export function getCertFingerprints(configuredFingerprints?: string): string[] {
  if (!configuredFingerprints) {
    return DEFAULT_CERT_FINGERPRINTS;
  }

  return configuredFingerprints
    .split(',')
    .map((fingerprint: string) => fingerprint.trim())
    .filter(Boolean);
}
