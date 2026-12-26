import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

type AndroidManifestShape = {
  manifest: {
    application?: Array<{ $?: Record<string, string> }>;
  };
};

type ManifestMod = { modResults: AndroidManifestShape };

type TransferPlugin = {
  (config: { name: string; slug: string }): {
    mods: { android: { manifest(config: object): Promise<ManifestMod> } };
  };
  applyRules(androidManifest: AndroidManifestShape): AndroidManifestShape;
  buildRuleFiles(read?: (file: string) => string): Record<string, string>;
};

const plugin = require('../../../plugins/with-secure-store-and-attempt-transfer.js') as TransferPlugin;

const secureStoreRules = {
  'android:fullBackupContent': '@xml/secure_store_backup_rules',
  'android:dataExtractionRules': '@xml/secure_store_data_extraction_rules',
};

function section(xml: string, name: string) {
  return new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml)?.[1] ?? '';
}

function entriesOf(xml: string) {
  return [...xml.matchAll(/<(include|exclude) [^>]*>/g)].map(([entry]) => entry);
}

const preferences = [
  '<include domain="sharedpref" path="."/>',
  // What expo-secure-store keeps out, the climber's login among it.
  '<exclude domain="sharedpref" path="SecureStore"/>',
];

describe('with-secure-store-and-attempt-transfer', () => {
  it('brings expo-secure-store along, and lets it go first', async () => {
    const config = plugin({ name: 'Boardsesh', slug: 'boardsesh' });

    const result = await config.mods.android.manifest({
      ...config,
      modRequest: { platform: 'android', modName: 'manifest' },
      modResults: { manifest: { application: [{ $: { 'android:name': '.MainApplication' } }] } },
    });
    expect(result.modResults.manifest.application?.[0].$).toEqual({
      'android:name': '.MainApplication',
      'android:fullBackupContent': '@xml/boardsesh_backup_rules',
      'android:dataExtractionRules': '@xml/boardsesh_data_extraction_rules',
    });
  });

  it('takes the place of the rules of expo-secure-store', () => {
    const result = plugin.applyRules({
      manifest: { application: [{ $: { 'android:name': '.MainApplication', ...secureStoreRules } }] },
    });

    expect(result.manifest.application?.[0].$).toEqual({
      'android:name': '.MainApplication',
      'android:fullBackupContent': '@xml/boardsesh_backup_rules',
      'android:dataExtractionRules': '@xml/boardsesh_data_extraction_rules',
    });
    expect(plugin.applyRules(structuredClone(result))).toEqual(result);
  });

  it('fails the prebuild without them, or with rules of somebody else', () => {
    const apply = ($: Record<string, string>) => () => plugin.applyRules({ manifest: { application: [{ $ }] } });

    expect(apply({})).toThrow("expo-secure-store's own rules");
    expect(apply({ ...secureStoreRules, 'android:dataExtractionRules': '@xml/other' })).toThrow('@xml/other');
    expect(() => plugin.applyRules({ manifest: {} })).toThrow('no <application>');
  });

  it('moves the list from phone to phone on Android 12, and keeps it out of the cloud', () => {
    const rules = plugin.buildRuleFiles()['xml/boardsesh_data_extraction_rules.xml'];

    expect(entriesOf(section(rules, 'cloud-backup'))).toEqual(preferences);
    expect(entriesOf(section(rules, 'device-transfer'))).toEqual([
      ...preferences,
      '<include domain="file" path="attempt-index/"/>',
    ]);
  });

  it('does the same from Android 9 on, and leaves the list out where the flag is unknown', () => {
    const files = plugin.buildRuleFiles();

    expect(entriesOf(files['xml/boardsesh_backup_rules.xml'])).toEqual(preferences);
    expect(entriesOf(files['xml-v28/boardsesh_backup_rules.xml'])).toEqual([
      ...preferences,
      '<include domain="file" path="attempt-index/" requireFlags="deviceToDeviceTransfer"/>',
    ]);
  });

  it('fails the prebuild when the rules of expo-secure-store look different', () => {
    expect(() => plugin.buildRuleFiles(() => '<data-extraction-rules/>')).toThrow('exactly one </device-transfer>');
  });
});
