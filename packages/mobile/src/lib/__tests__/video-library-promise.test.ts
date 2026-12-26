import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// Climbers are told: we only open videos you film or pick, we don't look through the rest, and we never delete
// anything. A change that needs a new line here breaks that promise, or needs new words for it first.

const MOBILE = join(__dirname, '../../..');
const SKIPPED = new Set(['node_modules', 'build', 'Pods', 'tests', 'test', '__tests__', '.gradle']);

function filesIn(folder: string, extensions: RegExp): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) {
      return SKIPPED.has(entry.name) ? [] : filesIn(path, extensions);
    }
    return extensions.test(entry.name) ? [path] : [];
  });
}

const withoutComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/** "file: what was found", once for each time it is there. */
function uses(files: string[], pattern: RegExp): string[] {
  return files
    .flatMap((file) => {
      const found = withoutComments(readFileSync(file, 'utf8')).match(pattern) ?? [];
      return found.map((use) => `${relative(MOBILE, file)}: ${use.replace(/\s+/g, '')}`);
    })
    .sort();
}

const swift = ['modules', 'plugins', 'targets'].flatMap((folder) => filesIn(join(MOBILE, folder), /\.(swift|mm?|h)$/));
const kotlin = ['modules', 'plugins'].flatMap((folder) => filesIn(join(MOBILE, folder), /\.(kt|java)$/));
const INTAKE = 'modules/video-intake/ios';
const CARDS = 'modules/instagram-share/ios/InstagramShareModule.swift';

describe('what we do in the photo library', () => {
  it('lists the library in one place only: the videos just chosen in the prompt', () => {
    expect(uses(swift, /fetchAssets\((?!withLocalIdentifiers)|fetchKeyAssets|fetchMoments|fetchTopLevel\w+/g)).toEqual([
      `${INTAKE}/LibraryVideos.swift: fetchAssets(`,
    ]);
    expect(uses(swift, /chosenInThePrompt\(\)/g)).toEqual([
      `${INTAKE}/LibraryPrompts.swift: chosenInThePrompt()`,
      `${INTAKE}/LibraryVideos.swift: chosenInThePrompt()`,
    ]);
    expect(
      uses(swift, /fetchAssetCollections\((?!withLocalIdentifiers)|registerChangeObserver|\.register\(self/g),
    ).toEqual([]);
  });

  it('writes to it for a card, a filmed video and our album, and nowhere else', () => {
    expect(uses(swift, /performChanges(?:AndWait)?\b|UIImageWriteToSavedPhotosAlbum|UISaveVideoAtPath\w+/g)).toEqual([
      `${CARDS}: performChanges`,
      `${INTAKE}/LibrarySaves.swift: performChangesAndWait`,
      `${INTAKE}/LibrarySaves.swift: performChangesAndWait`,
      `${INTAKE}/LibrarySaves.swift: performChangesAndWait`,
    ]);
  });

  it('never deletes or changes a video, or deletes an album', () => {
    expect(
      uses(swift, /deleteAssets\w*|PHAssetChangeRequest\(for|PHContentEditingOutput|revertAssetContent\w*/g),
    ).toEqual([]);
  });

  it('asks in one place, and only for the library as a whole', () => {
    expect(uses(swift, /requestAuthorization\(for:\s*\.readWrite/g)).toEqual([
      `${INTAKE}/LibraryPrompts.swift: requestAuthorization(for:.readWrite`,
    ]);
  });

  it('asks Android for no permission, and deletes nothing there', () => {
    const manifests = ['modules', 'plugins'].flatMap((folder) => filesIn(join(MOBILE, folder), /\.(xml|js|ts)$/));
    expect(uses([...manifests, join(MOBILE, 'app.config.ts')], /android\.permission\.READ_MEDIA\w*/g)).toEqual([]);
    expect(uses(kotlin, /createDeleteRequest|createTrashRequest|createWriteRequest/g)).toEqual([]);
  });

  it('has no package that can do any of it for us', () => {
    const { dependencies } = JSON.parse(readFileSync(join(MOBILE, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(Object.keys(dependencies).filter((name) => /media-library|camera-roll|photo-?kit/i.test(name))).toEqual([]);
  });
});
