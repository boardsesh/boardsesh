import { existsSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const expoRequire = createRequire(require.resolve('expo/package.json'));
const { resolve } = expoRequire('@expo/metro/metro-resolver') as {
  resolve(context: object, moduleName: string, platform: string): { filePath: string };
};
const { resolver } = require('../../metro.config.js') as {
  resolver: { resolverMainFields: string[]; assetExts: string[] };
};
const expoUi = dirname(require.resolve('@expo/ui/package.json'));
const mobileRoot = join(__dirname, '../..');
const facade = join(mobileRoot, 'src/components/sheet-presentation.tsx');
const sheets = '@expo/ui/community/bottom-sheet';

// Use the installed Metro resolver and the app's config. Only replace the file
// map so a unit test can follow real package exports without crawling the repo.
function getPackage(manifest: string) {
  return existsSync(manifest) ? (require(manifest) as object) : null;
}

function resolveImport(platform: string, originModulePath: string, moduleName: string) {
  const context = {
    ...resolver,
    originModulePath,
    mainFields: resolver.resolverMainFields,
    assetExts: new Set(resolver.assetExts),
    isESMImport: true,
    preferNativePlatform: platform !== 'web',
    customResolverOptions: {},
    getPackage,
    getPackageForModule(file: string) {
      for (let directory = dirname(file); directory !== dirname(directory); directory = dirname(directory)) {
        const packageJson = getPackage(join(directory, 'package.json'));
        if (packageJson) {
          return { rootPath: directory, packageRelativePath: relative(directory, file), packageJson };
        }
      }
      return null;
    },
    fileSystemLookup(file: string) {
      const stat = statSync(file, { throwIfNoEntry: false });
      return stat
        ? { exists: true, type: stat.isDirectory() ? 'd' : 'f', realPath: realpathSync(file) }
        : { exists: false };
    },
  };
  return resolve(context, moduleName, platform).filePath;
}

describe('Metro sheet patch resolution (#9062)', () => {
  it.each([
    ['ios', 'swift-ui'],
    ['android', 'jetpack-compose'],
  ])('bundles the checked %s sheet and shares its contexts', (platform, toolkit) => {
    const entry = resolveImport(platform, facade, sheets);
    const sheet = resolveImport(platform, entry, './BottomSheet');
    expect(sheet).toBe(join(expoUi, 'src/community/bottom-sheet', `BottomSheet.${platform}.tsx`));
    expect(resolveImport(platform, sheet, './context')).toBe(resolveImport(platform, entry, './context'));

    const toolkitEntry = resolveImport(platform, facade, `@expo/ui/${toolkit}`);
    expect(toolkitEntry).toBe(join(expoUi, 'build', toolkit, 'index.js'));
    expect(resolveImport(platform, sheet, `../../${toolkit}/Host`)).toBe(
      resolveImport(platform, toolkitEntry, './Host'),
    );
  });

  it('keeps the web adapter', () => {
    expect(resolveImport('web', facade, sheets)).toBe(join(mobileRoot, 'src/web-shims/bottom-sheet.tsx'));
  });
});
