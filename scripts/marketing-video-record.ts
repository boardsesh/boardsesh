/** Isolated device process for video:preview and platform-specific CI jobs. */
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { bootEmulator, EMULATOR_SERIAL, shutdownEmulator } from './lib/android-emulator';
import { ensureAndroidSdk } from './lib/android-sdk';
import { openPlaybackGate, recordStory } from './lib/marketing-video/capture-record';
import { loadProject } from './lib/marketing-video/project';
import { assertStoryId } from './lib/mobile-stories';
import { showcaseSystemImage } from './lib/showcase-video/android';
import {
  findOrCreateIosDevice,
  IOS_PHONE_SCREENSHOT_DEVICES,
  parseArgs,
  visualStorySession,
} from './mobile-screenshots';

function startAndroid() {
  const image = showcaseSystemImage(process.arch);
  const { env } = ensureAndroidSdk({ systemImage: image });
  Object.assign(process.env, env);
  const inventory = execFileSync('adb', ['devices'], { encoding: 'utf8' });
  if (inventory.split('\n').some((line) => line.startsWith(EMULATOR_SERIAL + '\t'))) {
    throw new Error(`Close ${EMULATOR_SERIAL} before recording. The recorder needs its own emulator.`);
  }
  process.env.BOARDSESH_AVD_NAME = 'Boardsesh_Marketing';
  const serial = bootEmulator(process.env, { reuse: false, systemImage: image });
  process.env.ANDROID_SERIAL = serial;
  return () => shutdownEmulator(serial, process.env);
}

async function main() {
  const [folder, platform, directory, ...indices] = process.argv.slice(2);
  if ((platform !== 'ios' && platform !== 'android') || !indices.length) {
    throw new Error('Expected project, platform, output folder and scene indices');
  }
  const project = loadProject(folder);
  const captures = indices.map((name) => {
    const scene = project.scenes[Number(name)];
    if (!/^\d+$/.test(name) || scene?.type !== 'app' || scene.platform !== platform) {
      throw new Error('Invalid story scene index ' + name);
    }
    return { name, storyId: assertStoryId(scene.story) };
  });
  const options = parseArgs(['--platform', platform]);
  options.appLocales = ['en-US'];
  let stopAndroid: (() => void) | undefined;
  if (platform === 'ios') {
    if (process.platform !== 'darwin') {
      throw new Error('Use a macOS runner to record iOS scenes.');
    }
    const device = findOrCreateIosDevice({
      ...IOS_PHONE_SCREENSHOT_DEVICES[0],
      name: process.env.BOARDSESH_IOS_SIMULATOR_UDID ?? 'Boardsesh Marketing',
    });
    options.devices = [device.name];
    options.shutdown = device.state !== 'Booted';
    options.appPath = process.env.SCREENSHOT_APP_PATH ?? null;
  } else {
    options.appPath = process.env.SCREENSHOT_APK_PATH ?? null;
    stopAndroid = startAndroid();
  }
  try {
    const gate = await openPlaybackGate();
    try {
      for (const story of visualStorySession(options, platform, { captures, port: gate.port })) {
        const scene = project.scenes[Number(story.name)];
        if (scene.type !== 'app') {
          throw new Error('Unexpected non-app take');
        }
        await recordStory(story, scene, join(directory, story.name + '.mp4'), gate);
      }
    } finally {
      gate.close();
    }
  } finally {
    stopAndroid?.();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
