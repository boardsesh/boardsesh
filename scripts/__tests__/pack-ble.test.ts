import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bleManifest, blePackages } from '../lib/pack-ble';

const versions = Object.fromEntries(blePackages.map((name, index) => [name, `1.2.${index}`]));
function workspace(directory: string) {
  return JSON.parse(readFileSync(new URL(`../../packages/shared/${directory}/package.json`, import.meta.url), 'utf8'));
}

describe('portable BLE release manifests', () => {
  it.each(blePackages)('publishes only compiled entries and portable dependencies for %s', (name) => {
    const directory = name.split('/')[1];
    const source = workspace(directory);
    const packaged = bleManifest(source, versions);
    expect(packaged).toMatchObject({
      name,
      version: versions[name],
      license: 'Apache-2.0',
      homepage: `https://github.com/boardsesh/boardsesh/blob/main/packages/shared/${directory}/README.md`,
      type: 'module',
      repository: { directory: `packages/shared/${directory}` },
      exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js', default: './dist/index.js' } },
    });
    expect(Object.keys(packaged.exports)).toEqual(Object.keys(source.exports));
    expect(Object.keys(packaged.dependencies)).toEqual(Object.keys(source.dependencies ?? {}));
    expect(JSON.stringify(packaged)).not.toMatch(/workspace:|src\/|devDependencies|scripts/);
    expect(source).toEqual(workspace(directory));
  });

  it('retains the lighting subpath and resolves Kilter dependencies independently', () => {
    expect(bleManifest(workspace('wled-ble-protocol'), versions).exports['./lighting']).toEqual({
      types: './dist/lighting.d.ts',
      import: './dist/lighting.js',
      default: './dist/lighting.js',
    });
    const dependencies = { '@boardsesh/aurora-ble-protocol': '2.3.0', '@boardsesh/ble-core': '3.0.1' };
    expect(bleManifest(workspace('kilter-ble-protocol'), { ...versions, ...dependencies }).dependencies).toEqual({
      '@boardsesh/aurora-ble-protocol': '^2.3.0',
      '@boardsesh/ble-core': '^3.0.1',
    });
  });

  it('rejects incomplete version plans and accidental internal dependencies', () => {
    expect(() => bleManifest(workspace('kilter-ble-protocol'), { '@boardsesh/kilter-ble-protocol': '1.0.1' })).toThrow(
      'Missing or invalid portable BLE version',
    );
    expect(() => bleManifest(workspace('ble-core'), { '@boardsesh/ble-core': 'workspace:*' })).toThrow();
    expect(() => bleManifest(workspace('ble-protocol'), { ...versions, '@boardsesh/ble-protocol': '1.0.0' })).toThrow();
    const dependencies = { '@boardsesh/board-constants': 'workspace:*' };
    expect(() => bleManifest({ ...workspace('ble-core'), dependencies }, versions)).toThrow(
      '@boardsesh/board-constants',
    );
  });
});
