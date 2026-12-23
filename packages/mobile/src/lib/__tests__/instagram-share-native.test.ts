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

/** What an AsyncFunction takes from JS, spelled the same way for both languages. */
function argumentsOf(source: string, method: string): string[] {
  const [, body] = source.split(`AsyncFunction("${method}") {`);
  expect(body, `${method} is not registered`).toBeDefined();
  const [signature] = body.split(/->| in\n/);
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

  it('gives Instagram the sticker and caption only when there is one on iOS', () => {
    const [, reel] = swift.split('case let .reel(video, sticker, caption):');
    // Meta reads each layer from its own pasteboard item. The app ID is required, the sticker is not.
    expect(reel).toMatch(/if let caption \{\s*background\[UTType\.utf8PlainText\.identifier\]/);
    expect(reel).toMatch(/if let sticker \{\s*layers\.append\(\["com\.instagram\.sharedSticker\.stickerImage"/);
    expect(reel).toMatch(/\}\s*layers\.append\(\["com\.instagram\.sharedSticker\.appID": appID\]\)/);
  });

  it('lets Instagram read exactly the files it is sent on Android', () => {
    expect(kotlin).toContain('if (sticker != null) putExtra("interactive_asset_uri", sticker)');
    expect(kotlin).toContain('startEditor(intent, listOfNotNull(video, sticker), caption)');
    expect(kotlin).toContain('assets.drop(1).forEach { addItem(ClipData.Item(it)) }');
    expect(kotlin).toContain('intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)');
  });

  it('hides the copied caption from the Android clipboard preview', () => {
    expect(kotlin).toMatch(/if \(caption != null\) \{[^}]*putBoolean\(ClipDescription\.EXTRA_IS_SENSITIVE, true\)/);
  });
});
