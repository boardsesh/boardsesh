/// <reference types="node" />

import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import buildExpoConfig from '../packages/mobile/app.config';

type FontProps = { fonts: string[] };
type HashSource = { type: string; filePath?: string; reasons: string[]; hash?: string | null };
type FontModContext = {
  name: string;
  slug: string;
  modResults: { UIAppFonts?: string[] };
  modRequest: {
    projectRoot: string;
    platformProjectRoot: string;
    platform: string;
    modName: string;
    introspect: boolean;
  };
};
type FontMod = (context: FontModContext) => Promise<FontModContext>;
type FontPlugin = (
  config: { name: string; slug: string },
  props: FontProps,
) => {
  mods: { android: { dangerous: FontMod }; ios: { infoPlist: FontMod; xcodeproj: FontMod } };
};

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../packages/mobile');
const requireFromMobile = createRequire(join(MOBILE_ROOT, 'package.json'));
const FONT_MODULE = '@react-native-vector-icons/material-design-icons/fonts/MaterialDesignIcons.ttf';
const FONT_PATH = requireFromMobile.resolve(FONT_MODULE);
const FONT_BYTES = readFileSync(FONT_PATH);
const temporaryRoots: string[] = [];
const fingerprintRoot = dirname(requireFromMobile.resolve('@expo/fingerprint/package.json'));
const expoSourcer = requireFromMobile(join(fingerprintRoot, 'build/sourcer/Expo.js')) as {
  getExpoConfigSourcesAsync(
    projectRoot: string,
    config: { exp: Record<string, unknown> },
    loadedModules: null,
    options: Record<string, unknown>,
  ): Promise<HashSource[]>;
};
const fingerprintOptions = requireFromMobile(join(fingerprintRoot, 'build/Options.js')) as {
  normalizeOptionsAsync(projectRoot: string, options: Record<string, unknown>): Promise<Record<string, unknown>>;
};
const fingerprintHash = requireFromMobile(join(fingerprintRoot, 'build/hash/Hash.js')) as {
  createFingerprintFromSourcesAsync(
    sources: HashSource[],
    projectRoot: string,
    options: Record<string, unknown>,
  ): Promise<{ hash: string; sources: HashSource[] }>;
};
const fontPlugin = requireFromMobile(
  join(dirname(requireFromMobile.resolve('expo-font/package.json')), 'plugin/build/withFonts.js'),
).default as FontPlugin;

function fontPluginProps(): FontProps {
  const config = buildExpoConfig({ config: {}, projectRoot: MOBILE_ROOT } as Parameters<typeof buildExpoConfig>[0]);
  const fontPlugins = (config.plugins ?? []).filter((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-font');
  expect(fontPlugins).toHaveLength(1);
  return (fontPlugins[0] as [string, FontProps])[1];
}

function temporaryRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'boardsesh-icon-font-'));
  temporaryRoots.push(root);
  return root;
}

/** Read the shipped font's actual PostScript name, which iOS returns to Expo. */
function postScriptNames(font: Buffer): string[] {
  const tableCount = font.readUInt16BE(4);
  for (let tableIndex = 0; tableIndex < tableCount; tableIndex++) {
    const tableStart = 12 + tableIndex * 16;
    if (font.toString('ascii', tableStart, tableStart + 4) !== 'name') {
      continue;
    }
    const nameOffset = font.readUInt32BE(tableStart + 8);
    const recordCount = font.readUInt16BE(nameOffset + 2);
    const stringsOffset = nameOffset + font.readUInt16BE(nameOffset + 4);
    const names: string[] = [];
    for (let recordIndex = 0; recordIndex < recordCount; recordIndex++) {
      const recordStart = nameOffset + 6 + recordIndex * 12;
      if (font.readUInt16BE(recordStart + 6) !== 6) {
        continue;
      }
      const platform = font.readUInt16BE(recordStart);
      const length = font.readUInt16BE(recordStart + 8);
      const start = stringsOffset + font.readUInt16BE(recordStart + 10);
      const encodedName = Buffer.from(font.subarray(start, start + length));
      names.push(
        platform === 0 || platform === 3 ? encodedName.swap16().toString('utf16le') : encodedName.toString('ascii'),
      );
    }
    return [...new Set(names)];
  }
  return [];
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('native icon font', () => {
  it('embeds the same font as the scoped renderer without duplicate native autolinking', () => {
    const { fonts } = fontPluginProps();
    expect(fonts).toHaveLength(1);
    expect(readFileSync(resolve(MOBILE_ROOT, fonts[0]))).toEqual(FONT_BYTES);
    expect(basename(fonts[0], '.ttf')).toBe('MaterialDesignIcons');
    expect(postScriptNames(FONT_BYTES)).toEqual(['MaterialDesignIcons']);
    const mobilePackage = JSON.parse(readFileSync(join(MOBILE_ROOT, 'package.json'), 'utf8')) as {
      expo: { autolinking: { exclude: string[] } };
    };
    expect(mobilePackage.expo.autolinking.exclude).toContain('@react-native-vector-icons/material-design-icons');
  });

  it('copies the real font to Android assets and declares it once in iOS UIAppFonts', async () => {
    const root = temporaryRoot();
    const plugin = fontPlugin({ name: 'FontFixture', slug: 'font-fixture' }, fontPluginProps());
    const context = (platform: string, modName: string): FontModContext => ({
      name: 'FontFixture',
      slug: 'font-fixture',
      modResults: {},
      modRequest: {
        projectRoot: MOBILE_ROOT,
        platformProjectRoot: join(root, platform),
        platform,
        modName,
        introspect: false,
      },
    });
    await plugin.mods.android.dangerous(context('android', 'dangerous'));
    const assetDirectory = join(root, 'android/app/src/main/assets/fonts');
    expect(readdirSync(assetDirectory)).toEqual(['MaterialDesignIcons.ttf']);
    expect(readFileSync(join(assetDirectory, 'MaterialDesignIcons.ttf'))).toEqual(FONT_BYTES);
    const iosContext = context('ios', 'infoPlist');
    iosContext.modResults.UIAppFonts = ['MaterialDesignIcons.ttf'];
    const iosResult = await plugin.mods.ios.infoPlist(iosContext);
    expect(iosResult.modResults.UIAppFonts).toEqual(['MaterialDesignIcons.ttf']);
    expect(plugin.mods.ios.xcodeproj).toBeTypeOf('function');
  });

  it.each(['ios', 'android'])('hashes embedded font bytes in the %s native fingerprint', async (platform) => {
    const root = temporaryRoot();
    const props = fontPluginProps();
    const fixtureFont = resolve(root, props.fonts[0]);
    mkdirSync(dirname(fixtureFont), { recursive: true });
    copyFileSync(FONT_PATH, fixtureFont);
    const options = await fingerprintOptions.normalizeOptionsAsync(root, { platforms: [platform], silent: true });
    const sources = await expoSourcer.getExpoConfigSourcesAsync(
      root,
      { exp: { name: 'FontFixture', slug: 'font-fixture', plugins: [['expo-font', props]] } },
      null,
      options,
    );
    const fontSource = sources.find((source) => source.filePath?.endsWith('MaterialDesignIcons.ttf'));
    expect(fontSource?.reasons).toContain('expoConfigExternalFile');
    const before = await fingerprintHash.createFingerprintFromSourcesAsync(sources, root, options);
    expect(before.sources.find((source) => source.filePath === fontSource?.filePath)?.hash).toMatch(/^[0-9a-f]{40}$/);
    const changedFont = Buffer.from(FONT_BYTES);
    changedFont[changedFont.length - 1] ^= 1;
    writeFileSync(fixtureFont, changedFont);
    const after = await fingerprintHash.createFingerprintFromSourcesAsync(sources, root, options);
    expect(after.hash).not.toBe(before.hash);
  });
});
