/// <reference types="node" />

import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const library = 'libboard_renderer_ffi.a';

describe('iOS renderer build', () => {
  let root: string;
  let framework: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'renderer-build-'));
    const scripts = join(root, 'scripts');
    mkdirSync(scripts);
    copyFileSync(join(import.meta.dirname, '../build-native-renderer.sh'), join(scripts, 'build-native-renderer.sh'));
    const ios = join(root, 'packages/mobile/modules/board-renderer/ios');
    framework = join(ios, 'BoardRendererNative.xcframework');
    mkdirSync(join(ios, 'include'), { recursive: true });
    writeFileSync(join(ios, 'include/board_renderer.h'), 'current header');
    mkdirSync(join(framework, 'ios-arm64/Headers'), { recursive: true });
    writeFileSync(join(framework, 'ios-arm64', library), 'old library');
    mkdirSync(join(framework, 'ios-arm64_x86_64-simulator'));
    writeFileSync(join(framework, 'ios-arm64_x86_64-simulator', library), 'simulator');
    writeFileSync(join(framework, 'Info.plist'), 'pod layout');

    for (const command of ['rustup', 'lipo', 'xcodebuild']) {
      writeFileSync(join(scripts, command), `#!/bin/sh\necho "${command} $*"\n`, { mode: 0o755 });
    }
    writeFileSync(
      join(scripts, 'cargo'),
      `#!/bin/bash
set -eu
while [ "$1" != --target ]; do shift; done
target="$2"
echo "cargo $target debug=$CARGO_PROFILE_RELEASE_DEBUG strip=$CARGO_PROFILE_RELEASE_STRIP"
mkdir -p "packages/board-renderer/target/$target/release"
echo "$target" > "packages/board-renderer/target/$target/release/${library}"
`,
      { mode: 0o755 },
    );
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function build(deviceOnly: string) {
    return spawnSync('bash', ['scripts/build-native-renderer.sh', 'ios'], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, BOARDSESH_IOS_DEVICE_ONLY: deviceOnly, PATH: `${root}/scripts:${process.env.PATH}` },
    });
  }

  it('refreshes the device library and header with DWARF while preserving the CocoaPods layout', () => {
    const result = build('1');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('cargo aarch64-apple-ios debug=2 strip=none');
    expect(result.stdout).not.toMatch(/apple-ios-sim|x86_64-apple-ios|lipo|xcodebuild/);
    expect(readFileSync(join(framework, 'ios-arm64', library), 'utf8')).toBe('aarch64-apple-ios\n');
    expect(readFileSync(join(framework, 'ios-arm64/Headers/board_renderer.h'), 'utf8')).toBe('current header');
    expect(readFileSync(join(framework, 'ios-arm64_x86_64-simulator', library), 'utf8')).toBe('simulator');
    expect(readFileSync(join(framework, 'Info.plist'), 'utf8')).toBe('pod layout');
  });

  it('rebuilds both simulator architectures for a normal xcframework', () => {
    const result = build('');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('cargo aarch64-apple-ios-sim debug=2 strip=none');
    expect(result.stdout).toContain('cargo x86_64-apple-ios debug=2 strip=none');
    expect(result.stdout).toContain('lipo -create');
    expect(result.stdout).toContain('xcodebuild -create-xcframework');
  });
});
