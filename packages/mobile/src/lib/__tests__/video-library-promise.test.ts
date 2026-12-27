import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// Climbers are told: we only open videos you film or pick, we don't look through the rest, and we never delete
// anything. A change that needs a new line here breaks that promise, or needs new words for it first.

const MOBILE = join(__dirname, '../../..');
const SKIPPED = new Set(['node_modules', 'build', 'Pods', 'tests', 'test', 'androidTest', '__tests__', '.gradle']);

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
const ANDROID = 'modules/video-intake/android/src/main/java/com/boardsesh/videointake';
const ANDROID_CARDS =
  'modules/instagram-share/android/src/main/java/com/boardsesh/instagramshare/InstagramShareModule.kt';
const ANDROID_FOLDER = 'modules/attempt-storage/android/src/main/java/com/boardsesh/attemptstorage/AttemptTree.kt';
const ANDROID_COMPARISONS = 'modules/video-cut/android/src/main/java/com/boardsesh/videocut/VideoSaver.kt';
const CARDS = 'modules/instagram-share/ios/InstagramShareModule.swift';
/** A comparison that the climber made, when they tap Save to Photos. */
const COMPARISONS = 'modules/video-cut/ios/PhotoSaver.swift';

describe('what we do in the photo library', () => {
  it('lists the library in one place only: the videos just chosen in the prompt', () => {
    expect(
      uses(
        swift,
        /fetchAssets\w*(?!\w|\(withLocalIdentifiers)|fetchKeyAssets|fetchMoments|fetchTopLevel\w+|PHCollectionList/g,
      ),
    ).toEqual([`${INTAKE}/LibraryVideos.swift: fetchAssets`]);
    expect(uses(swift, /chosenInThePrompt\(\)/g)).toEqual([
      `${INTAKE}/LibraryPrompts.swift: chosenInThePrompt()`,
      `${INTAKE}/LibraryVideos.swift: chosenInThePrompt()`,
    ]);
    expect(
      uses(
        swift,
        /fetchAssetCollections\w*(?!\w|\(withLocalIdentifiers)|registerChangeObserver|PHPhotoLibraryChangeObserver/g,
      ),
    ).toEqual([]);
  });

  it('writes to it for a card, a filmed video, a comparison and our album, and nowhere else', () => {
    expect(uses(swift, /performChanges(?:AndWait)?\b|UIImageWriteToSavedPhotosAlbum|UISaveVideoAtPath\w+/g)).toEqual([
      `${CARDS}: performChanges`,
      `${COMPARISONS}: performChanges`,
      `${INTAKE}/LibrarySaves.swift: performChangesAndWait`,
      `${INTAKE}/LibrarySaves.swift: performChangesAndWait`,
      `${INTAKE}/LibrarySaves.swift: performChangesAndWait`,
    ]);
  });

  it('never deletes or changes a video, or deletes an album', () => {
    expect(
      uses(swift, /\bdeleteAsset\w*|\bPHAssetChangeRequest\b|PHContentEditingOutput|revertAssetContent\w*|isFavorite/g),
    ).toEqual([]);
    expect(uses(swift, /PH\w+(?:Creation|Change)Request\b(?:\.\w+)?/g)).toEqual([
      `${CARDS}: PHAssetCreationRequest.forAsset`,
      `${COMPARISONS}: PHAssetCreationRequest.forAsset`,
      `${INTAKE}/LibrarySaves.swift: PHAssetCollectionChangeRequest`,
      `${INTAKE}/LibrarySaves.swift: PHAssetCollectionChangeRequest.creationRequestForAssetCollection`,
      `${INTAKE}/LibrarySaves.swift: PHAssetCreationRequest.forAsset`,
    ]);
  });

  it('asks in one place, and for a card or a comparison only to add it', () => {
    expect(
      uses(swift, /PHPhotoLibrary\s*\.\s*requestAuthorization\b(?:\(for:\s*[.\w]+)?|\[PHPhotoLibrary requestAuth\w*/g),
    ).toEqual([
      `${CARDS}: PHPhotoLibrary.requestAuthorization(for:.addOnly`,
      `${COMPARISONS}: PHPhotoLibrary.requestAuthorization(for:.addOnly`,
      `${INTAKE}/LibraryPrompts.swift: PHPhotoLibrary.requestAuthorization(for:.readWrite`,
    ]);
  });

  it('asks Android for no permission, and deletes nothing there', () => {
    const manifests = ['modules', 'plugins'].flatMap((folder) => filesIn(join(MOBILE, folder), /\.(xml|js|ts)$/));
    expect(uses([...manifests, join(MOBILE, 'app.config.ts')], /android\.permission\.READ_MEDIA\w*/g)).toEqual([]);
    expect(uses(kotlin, /createDeleteRequest|createTrashRequest|createWriteRequest/g)).toEqual([]);
  });

  it('looks up one video at a time on Android, and lists only what a cut-off save left', () => {
    // `videos` is the whole list, and MediaStoreGallery asks it for unfinished videos of the app itself.
    expect(uses(kotlin, /resolver\s*\??\.\s*query\([^,]*,/gi)).toEqual([
      `${ANDROID_FOLDER}: resolver.query(listing,`,
      `${ANDROID_FOLDER}: resolver.query(uri,`,
      `${ANDROID}/MediaStoreGallery.kt: resolver.query(MediaStore.setIncludePending(videos),`,
      `${ANDROID}/MediaStoreGallery.kt: resolver.query(Uri.parse(uri),`,
      `${ANDROID}/MediaStoreGallery.kt: resolver.query(videos,`,
      `${ANDROID}/PickedVideo.kt: resolver.query(uri,`,
      `${ANDROID}/VideoLibraryReader.kt: resolver.query(uri,`,
    ]);
    expect(uses(kotlin, /IS_PENDING\}=1 AND [^"]*/g)).toEqual([
      `${ANDROID}/MediaStoreGallery.kt: IS_PENDING}=1AND\${MediaColumns.OWNER_PACKAGE_NAME}=?`,
    ]);
  });

  it('writes to the library on Android for a card, a filmed video and a comparison, and deletes only what it did not finish', () => {
    expect(uses(kotlin, /resolver\s*\??\.\s*(?:insert|update|delete|bulkInsert|applyBatch)\([^,]*,/gi)).toEqual([
      `${ANDROID_CARDS}: resolver.delete(saved,`,
      `${ANDROID_CARDS}: resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI,`,
      `${ANDROID_CARDS}: resolver.update(saved,`,
      `${ANDROID_COMPARISONS}: resolver.delete(saved,`,
      `${ANDROID_COMPARISONS}: resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI,`,
      `${ANDROID_COMPARISONS}: resolver.update(saved,`,
      `${ANDROID}/MediaStoreGallery.kt: resolver.delete(Uri.parse(uri),`,
      `${ANDROID}/MediaStoreGallery.kt: resolver.insert(videos,`,
      `${ANDROID}/MediaStoreGallery.kt: resolver.update(Uri.parse(uri),`,
    ]);
    // The ways around the names above.
    expect(
      uses(
        kotlin,
        /acquire\w*ContentProviderClient|resolver\s*\??\.\s*(?:run|apply|let|also)\b|with\(\w*resolver|fun ContentResolver\.\w+|MediaScannerConnection|loaderManager|CursorLoader/gi,
      ),
    ).toEqual([`${ANDROID}/PickedVideo.kt: funContentResolver.openAsFilmed`]);
  });

  it('has no package that can do any of it for us', () => {
    const { dependencies } = JSON.parse(readFileSync(join(MOBILE, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(Object.keys(dependencies).filter((name) => /media-library|camera-roll|photo-?kit/i.test(name))).toEqual([]);
  });
});
