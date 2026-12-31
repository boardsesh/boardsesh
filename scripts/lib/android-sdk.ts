/// <reference types="node" />

/**
 * Idempotent Android SDK + JDK bootstrap for the local emulator screenshot flow.
 *
 * Everything installs under ~/.cache/boardsesh/ so a clean Linux box (no Android
 * Studio) becomes able to boot an emulator and run the RN dev-client with one
 * command. If a real SDK already exists at $ANDROID_HOME we reuse it and only add
 * the packages we need.
 *
 * Java note: sdkmanager/avdmanager (and the Gradle fallback build) are JVM tools
 * that want JDK 21 — this box ships only JDK 26, which Gradle/the RN plugin reject.
 * So we provision a Temurin 21 into the cache and point JAVA_HOME at it for every
 * Java invocation. The emulator and adb are native binaries and need no JDK.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { commandExists, runCapture, runInherit } from './exec';

const LOG = '[android-sdk]';

export const CACHE_ROOT = join(homedir(), '.cache', 'boardsesh');
export const DEFAULT_SDK_HOME = join(CACHE_ROOT, 'android-sdk');
export const JDK21_HOME = join(CACHE_ROOT, 'jdk-21');

// Tools 23 understand the API 37.0 package in Google's repository v3 schema.
const CMDLINE_TOOLS_VERSION = '16111833';
const CMDLINE_TOOLS_MAJOR_VERSION = 23;
/**
 * Pin the same SDK tools on every supported build host; never reuse another
 * host's zip. Google publishes one macOS archive per processor and no plain `mac`.
 */
export function cmdlineToolsDownload(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): {
  url: string;
  archiveName: string;
} {
  const resolveHost = () => {
    if (platform === 'darwin') {
      return arch === 'arm64' ? ('mac_arm64' as const) : ('mac_x86_64' as const);
    }
    if (platform === 'linux') {
      return 'linux' as const;
    }
    return null;
  };
  const host = resolveHost();
  if (!host) {
    throw new Error('Android SDK bootstrap supports macOS and Linux hosts');
  }
  return {
    url: `https://dl.google.com/android/repository/commandlinetools-${host}-${CMDLINE_TOOLS_VERSION}_latest.zip`,
    archiveName: `cmdline-tools-${host === 'linux' ? '' : `${host}-`}${CMDLINE_TOOLS_VERSION}.zip`,
  };
}

// Latest Temurin 21 GA for linux/x64. Redirects to the actual tarball.
const ADOPTIUM_JDK21_URL = 'https://api.adoptium.net/v3/binary/latest/21/ga/linux/x64/jdk/hotspot/normal/eclipse';

// Keep the emulator image independent from the SDK used to compile Expo modules.
export const ANDROID_API_LEVEL = 36;
export const ANDROID_COMPILE_SDK = 37;
export const ANDROID_COMPILE_PLATFORM = `${ANDROID_COMPILE_SDK}.0`;
export type AndroidEmulatorAbi = 'x86_64' | 'arm64-v8a';
/** The guest ABI this host's processor can accelerate; Apple silicon cannot boot an x86_64 image. */
export function hostEmulatorAbi(arch: string = process.arch): AndroidEmulatorAbi {
  return arch === 'arm64' ? 'arm64-v8a' : 'x86_64';
}
export function emulatorSystemImage(arch: string = process.arch, api: number = ANDROID_API_LEVEL): string {
  return `system-images;android-${api};google_apis;${hostEmulatorAbi(arch)}`;
}
export const SYSTEM_IMAGE = emulatorSystemImage();
export const BUILD_TOOLS_VERSION = `${ANDROID_COMPILE_SDK}.0.0`;

// Core packages to boot an emulator and install/run an APK (no Java build needed).
const SDK_PACKAGES_CORE = ['platform-tools', 'emulator', `platforms;android-${ANDROID_COMPILE_PLATFORM}`, SYSTEM_IMAGE];
// Extra packages the local Gradle fallback build needs.
const SDK_PACKAGES_BUILD = [`build-tools;${BUILD_TOOLS_VERSION}`];
// Subset of the core list a Gradle build alone needs: platform-tools + the
// platform, no emulator and no system-image (see EnsureSdkOptions.buildOnly).
const SDK_PACKAGES_BUILD_ONLY_CORE = SDK_PACKAGES_CORE.filter(
  (pkg) => pkg === 'platform-tools' || pkg.startsWith('platforms;'),
);

export interface EnsureSdkOptions {
  /** Emulator image to install instead of this host's default. */
  systemImage?: string;
  /** Also install build-tools — only needed for the local Gradle fallback build. */
  includeBuildTools?: boolean;
  /**
   * Skip `emulator` and the `system-images;...` package: a Gradle build never
   * boots an emulator, and in CI `reactivecircus/android-emulator-runner`
   * installs the system image itself, so pulling it here is a ~2GB download for
   * nothing. Only platform-tools + the platform package (plus build-tools, when
   * includeBuildTools is set) are installed.
   */
  buildOnly?: boolean;
}

export interface AndroidToolchain {
  home: string;
  java21: string | null;
  env: NodeJS.ProcessEnv;
}

/**
 * Resolve which SDK dir to use. Honour an already-populated $ANDROID_HOME (e.g. a
 * contributor's Android Studio install); otherwise use our cache. The configured
 * default on this box points at a non-existent path, so the existsSync gate matters.
 */
export function resolveAndroidHome(): string {
  const configured = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
  if (configured && (existsSync(join(configured, 'platform-tools')) || existsSync(join(configured, 'cmdline-tools')))) {
    return configured;
  }
  return DEFAULT_SDK_HOME;
}

export function sdkmanagerPath(home: string): string {
  return join(home, 'cmdline-tools', 'latest', 'bin', 'sdkmanager');
}

export function avdmanagerPath(home: string): string {
  return join(home, 'cmdline-tools', 'latest', 'bin', 'avdmanager');
}

export function adbPath(home: string): string {
  return join(home, 'platform-tools', 'adb');
}

export function emulatorPath(home: string): string {
  return join(home, 'emulator', 'emulator');
}

/** True if `javaHome` has a `bin/java` that reports itself as JDK 21. */
function isJdk21(javaHome: string): boolean {
  const javaBin = join(javaHome, 'bin', 'java');
  if (!existsSync(javaBin)) {
    return false;
  }
  const version = runCapture(javaBin, ['-version']);
  return /(version "21|openjdk 21|\b21\.\d)/.test(`${version.stderr}${version.stdout}`);
}

/** Locate a JDK 21 (JAVA_HOME, override env, our cache, a system install) without downloading. */
function findJava21(): string | null {
  // actions/setup-java exports JAVA_HOME under /opt/hostedtoolcache, which none
  // of the other candidate roots below cover. Only accept it once it's proven to
  // be JDK 21 — never trust an arbitrary JAVA_HOME.
  const javaHomeEnv = process.env.JAVA_HOME;
  if (javaHomeEnv && isJdk21(javaHomeEnv)) {
    return javaHomeEnv;
  }

  const override = process.env.JAVA21_HOME ?? process.env.JAVA_21_HOME;
  if (override && isJdk21(override)) {
    return override;
  }
  if (isJdk21(JDK21_HOME)) {
    return JDK21_HOME;
  }
  if (process.platform === 'darwin') {
    const prefix = process.arch === 'arm64' ? '/opt/homebrew' : '/usr/local';
    const home = join(prefix, 'opt/openjdk@21/libexec/openjdk.jdk/Contents/Home');
    if (isJdk21(home)) {
      return home;
    }
  }

  const searchDirs = ['/usr/lib/jvm', '/usr/java', join(homedir(), '.sdkman', 'candidates', 'java')];
  for (const dir of searchDirs) {
    if (!existsSync(dir)) {
      continue;
    }
    for (const entry of readdirSync(dir)) {
      if (!entry.includes('21')) {
        continue;
      }
      const javaHome = join(dir, entry);
      if (isJdk21(javaHome)) {
        return javaHome;
      }
    }
  }
  return null;
}

function downloadJava21(): string {
  if (process.platform !== 'linux' || process.arch !== 'x64') {
    throw new Error('Install JDK 21 and set JAVA_HOME to its home directory before starting the Android emulator.');
  }
  console.log(
    `${LOG} Provisioning Temurin JDK 21 (~190MB; sdkmanager/avdmanager/Gradle need it, this box has only JDK 26)...`,
  );
  mkdirSync(JDK21_HOME, { recursive: true });
  const tarball = join(CACHE_ROOT, 'jdk-21.tar.gz');
  const download = runCapture('curl', ['-fLs', '-o', tarball, ADOPTIUM_JDK21_URL]);
  if (download.status !== 0) {
    throw new Error(`Failed to download JDK 21: ${download.stderr || download.status}`);
  }
  // --strip-components=1 drops the tarball's top-level jdk-21.x dir so JDK21_HOME
  // directly contains bin/, lib/, ...
  const extract = runCapture('tar', ['-xzf', tarball, '-C', JDK21_HOME, '--strip-components=1']);
  if (extract.status !== 0) {
    throw new Error(`Failed to extract JDK 21: ${extract.stderr || extract.status}`);
  }
  rmSync(tarball, { force: true });
  if (!existsSync(join(JDK21_HOME, 'bin', 'java'))) {
    throw new Error('JDK 21 extracted but bin/java is missing');
  }
  return JDK21_HOME;
}

/** JDK 21 path, downloading a Temurin build into the cache when none is found. */
export function resolveJava21(autoInstall = true): string | null {
  const found = findJava21();
  if (found) {
    return found;
  }
  if (!autoInstall) {
    return null;
  }
  return downloadJava21();
}

/** Augmented env: SDK paths on PATH, ANDROID_HOME/SDK_ROOT set, JAVA_HOME at JDK 21. */
export function androidEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const home = resolveAndroidHome();
  const java21 = findJava21();
  const pathParts = [
    join(home, 'cmdline-tools', 'latest', 'bin'),
    join(home, 'platform-tools'),
    join(home, 'emulator'),
  ];
  if (java21) {
    pathParts.unshift(join(java21, 'bin'));
  }
  const env: NodeJS.ProcessEnv = {
    ...base,
    ANDROID_HOME: home,
    ANDROID_SDK_ROOT: home,
    PATH: `${pathParts.join(':')}:${base.PATH ?? ''}`,
  };
  if (java21) {
    env.JAVA_HOME = java21;
  }
  return env;
}

function hasCurrentCmdlineTools(home: string): boolean {
  if (!existsSync(sdkmanagerPath(home))) {
    return false;
  }
  const propertiesPath = join(home, 'cmdline-tools', 'latest', 'source.properties');
  if (!existsSync(propertiesPath)) {
    return false;
  }
  const revision = /^Pkg\.Revision\s*=\s*(\d+)/m.exec(readFileSync(propertiesPath, 'utf8'));
  return revision !== null && Number(revision[1]) >= CMDLINE_TOOLS_MAJOR_VERSION;
}

function ensureCmdlineTools(home: string): void {
  if (hasCurrentCmdlineTools(home)) {
    return;
  }
  if (!commandExists('unzip')) {
    throw new Error('`unzip` is required to install the Android command-line tools but is not on PATH.');
  }
  console.log(`${LOG} Installing Android command-line tools (${CMDLINE_TOOLS_VERSION})...`);
  mkdirSync(home, { recursive: true });
  const downloadSource = cmdlineToolsDownload();
  const zip = join(CACHE_ROOT, downloadSource.archiveName);
  if (!existsSync(zip)) {
    const download = runCapture('curl', ['-fLs', '-o', zip, downloadSource.url]);
    if (download.status !== 0) {
      throw new Error(`Failed to download cmdline-tools: ${download.stderr || download.status}`);
    }
  }
  const tmp = join(home, 'cmdline-tools', '.unzip-tmp');
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  const unzip = runCapture('unzip', ['-q', zip, '-d', tmp]);
  if (unzip.status !== 0) {
    throw new Error(`Failed to unzip cmdline-tools: ${unzip.stderr || unzip.status}`);
  }
  // The zip nests everything under a top-level `cmdline-tools/`; sdkmanager needs
  // the layout cmdline-tools/latest/bin/sdkmanager.
  const latest = join(home, 'cmdline-tools', 'latest');
  rmSync(latest, { recursive: true, force: true });
  renameSync(join(tmp, 'cmdline-tools'), latest);
  rmSync(tmp, { recursive: true, force: true });
  if (!existsSync(sdkmanagerPath(home))) {
    throw new Error('cmdline-tools installed but sdkmanager is missing');
  }
}

/** Map an sdkmanager package id to the on-disk path that proves it's installed. */
function packageInstallPath(home: string, pkg: string): string {
  if (pkg === 'platform-tools') {
    return join(home, 'platform-tools', 'adb');
  }
  if (pkg === 'emulator') {
    return join(home, 'emulator', 'emulator');
  }
  // `a;b;c` -> a/b/c
  return join(home, ...pkg.split(';'));
}

function acceptLicenses(home: string, env: NodeJS.ProcessEnv): void {
  // `yes` floods "y" to accept every license; its SIGPIPE exit is expected, so the
  // status is ignored.
  runCapture('sh', ['-c', `yes | "${sdkmanagerPath(home)}" --sdk_root="${home}" --licenses`], { env });
}

/**
 * Ensure the SDK is present: cmdline-tools, platform-tools, emulator, platform, and
 * this host's system image (plus build-tools when includeBuildTools is set). No-op when
 * everything is already installed.
 */
export function ensureAndroidSdk(options: EnsureSdkOptions = {}): AndroidToolchain {
  const home = resolveAndroidHome();
  mkdirSync(home, { recursive: true });

  const wanted = [
    ...(options.buildOnly
      ? SDK_PACKAGES_BUILD_ONLY_CORE
      : SDK_PACKAGES_CORE.map((pkg) => (pkg === SYSTEM_IMAGE ? (options.systemImage ?? SYSTEM_IMAGE) : pkg))),
    ...(options.includeBuildTools ? SDK_PACKAGES_BUILD : []),
  ];
  const needCmdlineTools = !hasCurrentCmdlineTools(home);
  const missing = wanted.filter((pkg) => !existsSync(packageInstallPath(home, pkg)));

  // sdkmanager/avdmanager are Java tools — provision JDK 21 only when we must run
  // them (a fresh install or missing packages). The download-only happy path on an
  // already-bootstrapped box needs no JDK, so don't pull one just to build the env.
  const java21 = needCmdlineTools || missing.length > 0 ? resolveJava21(true) : resolveJava21(false);

  if (needCmdlineTools) {
    ensureCmdlineTools(home);
  }
  const env = androidEnv(process.env);
  if (java21) {
    env.JAVA_HOME = java21;
  }

  if (missing.length > 0) {
    acceptLicenses(home, env);
    console.log(`${LOG} Installing SDK packages: ${missing.join(', ')}`);
    const status = runInherit(sdkmanagerPath(home), [`--sdk_root=${home}`, ...missing], { env });
    if (status !== 0) {
      throw new Error(`sdkmanager failed installing: ${missing.join(', ')}`);
    }
  } else {
    console.log(`${LOG} SDK packages already present.`);
  }

  return { home, java21, env };
}
