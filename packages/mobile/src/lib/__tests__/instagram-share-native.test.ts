import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Swift and Kotlin only compile in a native build, and nothing there compares
// the two or checks them against the JS calls. Shipped JS bundles call these
// methods by name and position, so pin both sides here.

const MODULE = join(__dirname, '../../../modules/instagram-share');
const swift = readFileSync(join(MODULE, 'ios/InstagramShareModule.swift'), 'utf8');
const kotlin = readFileSync(
  join(MODULE, 'android/src/main/java/com/boardsesh/instagramshare/InstagramShareModule.kt'),
  'utf8',
);

/** One AsyncFunction, from its arguments to the closing brace at its own indent. */
function bodyOf(source: string, method: string): string {
  const [, rest] = source.split(`AsyncFunction("${method}") {`);
  expect(rest, `${method} is not registered`).toBeDefined();
  return rest.split(/\n {8}\}/)[0];
}

/** What an AsyncFunction takes from JS, spelled the same way for both languages. */
function argumentsOf(source: string, method: string): string[] {
  const [signature] = bodyOf(source, method).split(/->| in\n/);
  return [...signature.matchAll(/(\w+): (String|Bool)(?:ean)?(\??)/g)].map(
    ([, name, type, optional]) => `${name.replace('appID', 'appId')}: ${type}${optional}`,
  );
}

describe('Instagram share native module', () => {
  it.each([
    ['isAvailable', ['action: String']],
    ['save', ['imageUri: String']],
    ['open', ['appId: String', 'imageUri: String', 'sticker: Bool', 'videoUri: String?']],
    ['openReelWithCaption', ['appId: String', 'imageUri: String', 'videoUri: String', 'caption: String']],
    ['openReel', ['appId: String', 'videoUri: String', 'stickerUri: String?', 'caption: String?']],
  ])('takes the same arguments for %s on both platforms', (method, expected) => {
    expect(argumentsOf(swift, method)).toEqual(expected);
    expect(argumentsOf(kotlin, method)).toEqual(expected);
  });

  it('passes every argument on to the editor on iOS', () => {
    expect(bodyOf(swift, 'open')).toContain(
      'Self.open(appID: appID, imageUri: imageUri, sticker: sticker, videoUri: videoUri, promise: promise)',
    );
    expect(bodyOf(swift, 'openReelWithCaption')).toContain(
      'Self.openReel(appID: appID, videoUri: videoUri, stickerUri: imageUri, caption: caption, promise: promise)',
    );
    expect(bodyOf(swift, 'openReel')).toContain(
      'Self.openReel(appID: appID, videoUri: videoUri, stickerUri: stickerUri, caption: caption, promise: promise)',
    );
  });

  it('passes every argument on to the editor on Android', () => {
    const open = bodyOf(kotlin, 'open');
    expect(open).toContain('openStory(appId, image, sticker)');
    expect(open).toContain('require(sticker) { "Reels require a sticker" }');
    expect(open).toContain('openReel(appId, video, image)');

    const openReelWithCaption = bodyOf(kotlin, 'openReelWithCaption');
    expect(openReelWithCaption).toContain('val sticker = imageAsset(imageUri)');
    expect(openReelWithCaption).toContain('openReel(appId, videoAsset(videoUri), sticker, caption)');

    const openReel = bodyOf(kotlin, 'openReel');
    expect(openReel).toContain('val sticker = stickerUri?.let { imageAsset(it) }');
    expect(openReel).toContain('openReel(appId, videoAsset(videoUri), sticker, caption)');
  });

  it('gives Instagram the sticker and caption only when there is one on iOS', () => {
    const [, reel] = swift.split('case let .reel(video, sticker, caption):');
    // Meta reads each layer from its own pasteboard item. The app ID is required, the sticker is not.
    expect(reel).toMatch(/if let caption \{\s*background\[UTType\.utf8PlainText\.identifier\]/);
    expect(reel).toMatch(/if let sticker \{\s*layers\.append\(\["com\.instagram\.sharedSticker\.stickerImage"/);
    expect(reel).toMatch(/\}\s*layers\.append\(\["com\.instagram\.sharedSticker\.appID": appID\]\)/);
  });

  it('checks the iPhone is active before putting a Reel on the clipboard', () => {
    const handoff = swift.split('private static func openInstagram(')[1];
    expect(handoff.split('pasteboard.setItems')[0]).toMatch(
      /if case \.reel = handoff, UIApplication\.shared\.applicationState != \.active \{[^}]*return/,
    );
  });

  it('lets Instagram read exactly the files it is sent on Android', () => {
    expect(kotlin).toContain('if (sticker != null) putExtra("interactive_asset_uri", sticker)');
    expect(kotlin).toContain('startEditor(intent, listOfNotNull(video, sticker), caption)');
    expect(kotlin).toContain('ClipData.newRawUri(null, assets.first())');
    expect(kotlin).toContain('assets.drop(1).forEach { addItem(ClipData.Item(it)) }');
    expect(kotlin).toContain('intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)');
  });

  it('copies the caption but hides it from the Android clipboard preview', () => {
    expect(kotlin).toMatch(/if \(caption != null\) \{[^}]*putBoolean\(ClipDescription\.EXTRA_IS_SENSITIVE, true\)/);
    expect(kotlin).toContain('.setPrimaryClip(clip)');
  });
});
