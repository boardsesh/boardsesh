import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { cppStorySourceSha256 } from '../cpp-story-provenance';
import { isReplayCapturePath } from '../screenshot-capture-source';
import { workDir } from './inputs';
import { sceneFrames, type AppScene, type Project } from './project';
import { fileDigest, sha256 } from './storage';

type Platform = AppScene['platform'];

export function storyTakes(project: Project, platform: Platform, source: string) {
  const takes = new Map<string, number[]>();
  project.scenes.forEach((scene, index) => {
    if (scene.type === 'app' && scene.platform === platform) {
      const key = sha256(JSON.stringify([source, platform, scene.story, sceneFrames(scene)]));
      const slots = takes.get(key) ?? [];
      slots.push(index);
      takes.set(key, slots);
    }
  });
  return takes;
}

export function captureSourceHash(root = process.cwd()) {
  return cppStorySourceSha256(
    root,
    (path) =>
      isReplayCapturePath(path) ||
      path.startsWith('packages/board-renderer/') ||
      path.startsWith('packages/shared-schema/') ||
      path === 'scripts/mobile-android-apk.ts' ||
      path === 'scripts/marketing-video-record.ts',
  );
}

function sourceIdentity(platform: Platform) {
  // The CI controller owns cross-run reuse. Locally include dirty and new app
  // sources, so an uncommitted change invalidates footage just like a commit.
  if (process.env.CI) {
    return 'ci';
  }
  const appPath = platform === 'ios' ? process.env.SCREENSHOT_APP_PATH : process.env.SCREENSHOT_APK_PATH;
  return JSON.stringify([
    captureSourceHash(),
    appPath,
    appPath && statSync(appPath).mtimeMs,
    process.env.BOARDSESH_IOS_SIMULATOR_UDID,
  ]);
}

/** Capture all misses for one platform in a single Metro/device session. */
export async function captureScenes(project: Project, dir: string, platform: Platform): Promise<void> {
  if (!project.scenes.some((scene) => scene.type === 'app' && scene.platform === platform)) {
    return;
  }
  const cache = resolve(workDir, 'story-cache');
  mkdirSync(cache, { recursive: true });
  mkdirSync(dir, { recursive: true });
  const stage = mkdtempSync(join(cache, 'take-'));
  try {
    const takes = storyTakes(project, platform, sourceIdentity(platform));
    const missing = new Map<string, number[]>();
    for (const [key, slots] of takes) {
      const path = join(cache, key + '.mp4');
      if (
        !process.env.CI &&
        existsSync(path) &&
        existsSync(path + '.sha256') &&
        readFileSync(path + '.sha256', 'utf8') === (await fileDigest(path))
      ) {
        for (const index of slots) {
          copyFileSync(path, join(dir, index + '.mp4'));
        }
      } else {
        missing.set(key, slots);
      }
    }
    if (!missing.size) {
      return;
    }
    const indices = Array.from(missing.values(), ([index]) => String(index));
    execFileSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/marketing-video-record.ts', project.dir, platform, stage, ...indices],
      {
        stdio: 'inherit',
      },
    );
    for (const [key, slots] of missing) {
      const source = join(stage, slots[0] + '.mp4');
      if (!statSync(source).size) {
        throw new Error('The recorder returned an empty video');
      }
      for (const index of slots) {
        copyFileSync(source, join(dir, index + '.mp4'));
      }
      if (!process.env.CI) {
        const path = join(cache, key + '.mp4');
        copyFileSync(source, path);
        writeFileSync(path + '.sha256', await fileDigest(source));
      }
    }
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
