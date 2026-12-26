import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => null }));

describe('attempt storage on older binaries and Android backups', () => {
  it('has no fallback to an unprotected folder when native support is absent', async () => {
    const { attemptStorage } = await import('../../../modules/attempt-storage/src');
    expect(attemptStorage).toBeNull();
  });

  it('keeps the Android file directory outside both backup and device transfer', () => {
    // SecureStore's existing allowlist is also what excludes filesDir/attempt-archive. Our plugin adds one other
    // folder to it. Catch any change to that scope before an SDK bump ships.
    const mobile = new URL('../../../', import.meta.url);
    const config = readFileSync(new URL('app.config.ts', mobile), 'utf8');
    expect(config).toContain("'./plugins/with-secure-store-and-attempt-transfer',");
    const rules = (name: string) =>
      readFileSync(
        new URL(`node_modules/expo-secure-store/android/src/main/res/xml/secure_store_${name}.xml`, mobile),
        'utf8',
      );
    const backup = rules('backup_rules');
    const transfer = rules('data_extraction_rules');
    for (const [xml, scope] of [
      [backup, 'full-backup-content'],
      [transfer, 'cloud-backup'],
      [transfer, 'device-transfer'],
    ]) {
      const contents = xml.split(`<${scope}>`)[1].split(`</${scope}>`)[0];
      expect(contents.match(/<include\s+domain="[^"]+"/g)).toEqual(['<include domain="sharedpref"']);
    }
  });
});
