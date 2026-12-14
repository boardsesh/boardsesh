/// <reference types="node" />

/**
 * Guards the React Native app's no-network board-art rule.
 *
 * Mobile board backgrounds must come from bundled `.webp` assets resolved to
 * `file://` paths. Remote user media is allowed; board art over HTTP is not.
 *
 * Usage: vp run check:mobile-board-art-network
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export type SourceFile = {
  path: string;
  text: string;
};

export type BoardArtNetworkViolation = {
  path: string;
  line: number;
  rule: string;
  text: string;
};

type Rule = {
  name: string;
  message: string;
  test: (lineText: string) => boolean;
};

const SOURCE_ROOTS = [
  'packages/mobile/app',
  'packages/mobile/src',
  'packages/mobile/modules/live-activity',
  'packages/mobile/targets/BoardseshWidgets',
  'packages/shared',
] as const;

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.swift']);

const IGNORED_PATH_PARTS = [
  '/__tests__/',
  '/generated/',
  '/ios-tests/',
  '/test/',
  '/tests/',
  '/board-backgrounds-manifest.ts',
  '.test.ts',
  '.test.tsx',
] as const;

const RULES: readonly Rule[] = [
  {
    name: 'remote-board-image-host',
    message: 'Do not reference hosted board-art URLs from mobile runtime code; use bundled manifest keys.',
    test: (lineText) => /https?:\/\/[^"'`\s)]*\/images\//.test(lineText),
  },
  {
    name: 'web-base-board-images',
    message: 'Do not build `${WEB_BASE_URL}/images/...` board-art URLs in mobile runtime code.',
    test: (lineText) => lineText.includes('WEB_BASE_URL') && lineText.includes('/images/'),
  },
  {
    name: 'image-prefetch',
    message:
      'Do not prefetch board art with Image.prefetch; resolve bundled assets instead. To decode a file already on the phone, use warmBoardArtMemory.',
    test: (lineText) => lineText.includes('Image.prefetch'),
  },
  {
    name: 'svg-image-background',
    message: 'Do not render board backgrounds through react-native-svg Image href; use bundled file paths.',
    test: (lineText) => /\bSvgImage\b/.test(lineText),
  },
  // NOTE: the `server-rendered-background` rule (forbidding include_background=1)
  // was removed for the 2.0 release. The Live Activity thumbnail now fetches the
  // server-composited board image, matching the legacy Capacitor app, because the
  // on-device bundled-art compositing never rendered correctly in production.
  // Re-adding offline board art (and this guard) is tracked in issue #2982.
] as const;

/**
 * The one place a react-native-svg `Image` is allowed: the spray wall look
 * picker's Android mesh (`docs/product/spray-walls.md`, "Previewing a look on the
 * phone"), which has to draw the owner's photo under an affine transform a
 * React Native view cannot apply on Android. It is not board art, and it is
 * never a network image. react-native-svg disk-caches network images, so a
 * remote href here would also leak a private photo into a cache nothing
 * clears. Read with comments stripped, the file must:
 *
 * - carry the runtime guard with or without braces, `if (!isLocalFileUri(photoUri)) { return null; }`
 *   as a statement of its own (text in a comment does not count);
 * - give every `href=` exactly `{photoUri}`, the value that guard checks;
 * - contain no http(s) literal.
 */
const SVG_IMAGE_LOCAL_FILE_EXEMPTIONS: ReadonlySet<string> = new Set([
  'packages/mobile/src/components/spray-wall/FlattenedSprayPhoto.tsx',
]);
const LOCAL_FILE_GUARD_STATEMENT =
  /^[ \t]*if \(!isLocalFileUri\(photoUri\)\)(?: return null;|\s*\{\s*return null;\s*\})[ \t]*$/m;

/**
 * The one place `Image.prefetch` is allowed: decoding board art that is already
 * a file on the phone into expo-image's memory cache, so a list row or the play
 * board paints its holds on the frame it mounts (`docs/mobile/react-native-performance.md`,
 * rule 6). It is never a download. Read with comments stripped, the file must:
 *
 * - narrow its input with the exact statement
 *   `const localUris = uris.filter(isLocalFileUri);`
 * - define that predicate as exactly `return uri.startsWith('file://');`
 * - make every `Image.prefetch(` call exactly `Image.prefetch(localUris, 'memory')`:
 *   the filtered list, decoded into memory, never written to a disk cache;
 * - never add to `localUris` after the filter (no `push`, `unshift`, `splice`,
 *   index write or reassignment);
 * - contain no http(s) literal.
 */
const IMAGE_PREFETCH_LOCAL_FILE_EXEMPTIONS: ReadonlySet<string> = new Set([
  'packages/mobile/src/lib/board-render/warm-board-art-memory.ts',
]);
const LOCAL_URI_FILTER_STATEMENT = /^[ \t]*const localUris = uris\.filter\(isLocalFileUri\);[ \t]*$/m;
const LOCAL_URI_PREDICATE_STATEMENT = /^[ \t]*return uri\.startsWith\('file:\/\/'\);[ \t]*$/m;

function isExemptLocalImagePrefetchFile(sourceFile: SourceFile): boolean {
  if (!IMAGE_PREFETCH_LOCAL_FILE_EXEMPTIONS.has(sourceFile.path)) {
    return false;
  }
  const code = stripComments(sourceFile.text);
  if (!LOCAL_URI_FILTER_STATEMENT.test(code) || !LOCAL_URI_PREDICATE_STATEMENT.test(code)) {
    return false;
  }
  if (/https?:\/\//.test(code)) {
    return false;
  }
  if (
    /\blocalUris\s*(\.\s*(push|unshift|splice|fill|copyWithin)\b|\[|=(?!=))/.test(
      code.replace(LOCAL_URI_FILTER_STATEMENT, ''),
    )
  ) {
    return false;
  }
  const prefetchCalls = code.match(/Image\.prefetch\([^)]*\)?/g) ?? [];
  return prefetchCalls.length > 0 && prefetchCalls.every((call) => call === "Image.prefetch(localUris, 'memory')");
}

/** Source with block and line comments removed (`://` in a string is kept). */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function isExemptLocalSvgImageFile(sourceFile: SourceFile): boolean {
  if (!SVG_IMAGE_LOCAL_FILE_EXEMPTIONS.has(sourceFile.path)) {
    return false;
  }
  const code = stripComments(sourceFile.text);
  if (!LOCAL_FILE_GUARD_STATEMENT.test(code)) {
    return false;
  }
  if (/https?:\/\//.test(code)) {
    return false;
  }
  const hrefs = code.match(/\bhref=\S*/g) ?? [];
  return hrefs.length > 0 && hrefs.every((href) => href === 'href={photoUri}');
}

function shouldScanPath(filePath: string): boolean {
  const normalized = filePath.replaceAll('\\', '/');
  if (IGNORED_PATH_PARTS.some((part) => normalized.includes(part))) {
    return false;
  }
  return SOURCE_EXTENSIONS.has(normalized.slice(normalized.lastIndexOf('.')));
}

function readSourceFiles(rootDir: string): SourceFile[] {
  const sourceFiles: SourceFile[] = [];

  function walk(directory: string): void {
    let entries: string[];
    try {
      entries = readdirSync(directory);
    } catch {
      return;
    }

    for (const entry of entries) {
      // Dependencies are not our source, and walking them also walks each
      // package's `node_modules/.bin`, where a stale symlink to a binary a
      // dependency no longer ships (typescript 7 dropped `bin/tsserver`) makes
      // the statSync below throw ENOENT and takes the whole guard down.
      if (entry === 'node_modules') {
        continue;
      }
      const absolutePath = join(directory, entry);
      const stats = statSync(absolutePath);
      if (stats.isDirectory()) {
        walk(absolutePath);
        continue;
      }
      if (!stats.isFile()) {
        continue;
      }
      const repoRelativePath = relative(rootDir, absolutePath).replaceAll('\\', '/');
      if (!shouldScanPath(repoRelativePath)) {
        continue;
      }
      sourceFiles.push({
        path: repoRelativePath,
        text: readFileSync(absolutePath, 'utf8'),
      });
    }
  }

  for (const sourceRoot of SOURCE_ROOTS) {
    walk(resolve(rootDir, sourceRoot));
  }
  return sourceFiles;
}

export function findMobileBoardArtNetworkViolations(sourceFiles: readonly SourceFile[]): BoardArtNetworkViolation[] {
  const violations: BoardArtNetworkViolation[] = [];

  for (const sourceFile of sourceFiles) {
    const lines = sourceFile.text.split(/\r?\n/);
    const localSvgImageFile = isExemptLocalSvgImageFile(sourceFile);
    const localImagePrefetchFile = isExemptLocalImagePrefetchFile(sourceFile);
    lines.forEach((lineText, lineIndex) => {
      for (const rule of RULES) {
        if (!rule.test(lineText)) {
          continue;
        }
        if (rule.name === 'svg-image-background' && localSvgImageFile) {
          continue;
        }
        if (rule.name === 'image-prefetch' && localImagePrefetchFile) {
          continue;
        }
        violations.push({
          path: sourceFile.path,
          line: lineIndex + 1,
          rule: `${rule.name}: ${rule.message}`,
          text: lineText.trim(),
        });
      }
    });
  }

  return violations;
}

export function main(): number {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const violations = findMobileBoardArtNetworkViolations(readSourceFiles(repoRoot));

  if (violations.length > 0) {
    console.error('[mobile-board-art-network] FAILED - board art can be fetched over the network:');
    for (const violation of violations) {
      console.error(`  ${violation.path}:${violation.line} ${violation.rule}`);
      console.error(`    ${violation.text}`);
    }
    return 1;
  }

  console.log('[mobile-board-art-network] OK - mobile board art stays on bundled assets.');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}
