/** The repository paths whose bytes decide whether an open OTA preview went stale. */

export type PreviewPlatform = 'ios' | 'android';

export const PLATFORMS: readonly PreviewPlatform[] = ['ios', 'android'];
const BOTH: readonly PreviewPlatform[] = PLATFORMS;
export const APP_CONFIG = 'packages/mobile/app.config.ts';

export interface RuntimeInput {
  path: string;
  platforms: readonly PreviewPlatform[];
}

/**
 * Every repository path that can move a preview's runtimeVersion, or stop a
 * candidate from publishing. It covers `affectsNativeFingerprint` in
 * mobile-ota-preview.yml (the gate's proof that a diff cannot move the
 * fingerprint; the test keeps the two aligned), the publisher workflow, whose
 * env is part of the resolved app config, and the eoas pin, whose mismatch with
 * main makes every candidate a `server-upgrade`.
 *
 * The repo-local fingerprint sources come from
 *   cd packages/mobile && vp exec expo-updates fingerprint:generate --platform <ios|android> --debug
 * (every `file`/`dir` source outside node_modules). The test pins that list;
 * re-run the command after adding a plugin input, an icon or a native target.
 */
export const RUNTIME_INPUTS: readonly RuntimeInput[] = [
  { path: 'package.json', platforms: BOTH },
  { path: 'pnpm-lock.yaml', platforms: BOTH },
  { path: 'pnpm-workspace.yaml', platforms: BOTH },
  { path: 'patches', platforms: BOTH },
  { path: APP_CONFIG, platforms: BOTH },
  { path: 'packages/mobile/package.json', platforms: BOTH },
  { path: 'packages/mobile/fingerprint.config.js', platforms: BOTH },
  { path: 'packages/mobile/react-native.config.js', platforms: BOTH },
  { path: 'packages/mobile/eas.json', platforms: BOTH },
  { path: 'packages/mobile/assets/icon.png', platforms: BOTH },
  { path: 'packages/mobile/assets/splash-icon.png', platforms: BOTH },
  { path: 'packages/mobile/assets/adaptive-icon.png', platforms: ['android'] },
  { path: 'packages/mobile/assets/monochrome-icon.png', platforms: ['android'] },
  { path: 'packages/mobile/plugins', platforms: BOTH },
  { path: 'packages/mobile/modules', platforms: BOTH },
  { path: 'packages/mobile/locales', platforms: BOTH },
  // fingerprint.config.js hashes the whole dir (widget Swift, Info.plist,
  // strings) on both platforms; it cannot scope a source to iOS (#7215).
  { path: 'packages/mobile/targets', platforms: BOTH },
  { path: 'packages/mobile/ios', platforms: ['ios'] },
  { path: 'packages/mobile/android', platforms: ['android'] },
  { path: '.github/workflows/mobile-ota-preview.yml', platforms: BOTH },
  // A candidate whose eoas pin differs from main's is skipped as `server-upgrade`
  // (mobile-ota-preview-candidates.ts), on either target.
  { path: 'scripts/lib/eoas.ts', platforms: BOTH },
];
