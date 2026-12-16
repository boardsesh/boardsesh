import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createProject } from './lib/marketing-video/scaffold';
import { loadProject, validateVideoId, type Project } from './lib/marketing-video/project';
import { addAssetReference } from './lib/marketing-video/asset-manifest';
import { capturePlan } from './lib/marketing-video/capture-plan';
import { prProjectIds, projectsRoot, readProjects, workDir } from './lib/marketing-video/inputs';
import { createVideoClient, hydrateAssets, importAsset } from './lib/marketing-video/storage';

async function capture(project: Project, dir: string, platform: 'ios' | 'android') {
  if (!project.scenes.some((scene) => scene.type === 'app' && scene.platform === platform)) {
    return;
  }
  mkdirSync(dir, { recursive: true });
  const { captureScenes } = await import('./lib/marketing-video/capture');
  await captureScenes(project, dir, platform);
}

export async function render(project: Project, root: string, output: string) {
  const { renderVideo } = await import('./lib/marketing-video/render');
  const appClips = new Map<number, string>();
  project.scenes.forEach((scene, index) => {
    if (scene.type === 'app') {
      appClips.set(index, resolve(root, 'captures', scene.platform, project.id, index + '.mp4'));
    }
  });
  mkdirSync(output, { recursive: true });
  const file = resolve(output, project.id + '.mp4');
  await renderVideo(project, { output: file, assetDir: resolve(root, 'assets'), appClips });
  console.log('Video ready at ' + file);
}

async function main([action, input, path, alias]: string[]) {
  if (input === '--help' || input === '-h') {
    console.log('vp run video:new -- ID | video:add -- ID FILE [NAME] | video:preview -- ID');
    return;
  }
  if (action === 'assemble') {
    return render(loadProject('/projects/' + validateVideoId(input)), '/input', '/output');
  }
  if (action === 'plan' || action === 'capture') {
    const ids = prProjectIds(process.env.VIDEO_BASE_SHA ?? '');
    const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const projects = readProjects(revision, ids, join(workDir, 'jobs', action));
    if (action === 'plan') {
      const plan = await capturePlan(projects, revision);
      appendFileSync(
        process.env.GITHUB_OUTPUT!,
        `platforms=${JSON.stringify(plan.platforms)}\ncache=${plan.cache}\nprojects=${plan.ids.join(',')}\n`,
      );
    } else {
      if (input !== 'ios' && input !== 'android') {
        throw new Error('Expected a capture platform');
      }
      const requested = new Set(process.env.VIDEO_CAPTURE_PROJECTS?.split(','));
      for (const project of projects) {
        if (!requested.has(project.id)) {
          continue;
        }
        await capture(project, resolve(workDir, 'captures', input, project.id), input);
      }
    }
    return;
  }
  if (!input || !['new', 'add', 'preview'].includes(action)) {
    throw new Error('Usage: vp run video:new -- ID | video:add -- ID FILE [NAME] | video:preview -- ID');
  }
  const id = validateVideoId(input);
  const dir = resolve(projectsRoot, id);
  if (action === 'new') {
    mkdirSync(projectsRoot, { recursive: true });
    createProject(dir, id);
    console.log('Edit ' + join(dir, 'video.toml'));
    return;
  }
  if (action === 'add') {
    if (!path || !existsSync(join(dir, 'video.toml'))) {
      throw new Error('Pass an existing project ID and a file to import.');
    }
    const name = alias ?? basename(path);
    await addAssetReference(dir, name, () => importAsset(createVideoClient(), path, join(workDir, 'assets'), name));
    console.log('Imported ' + name + '. Reference this name in video.toml.');
    return;
  }
  const project = loadProject(dir);
  await hydrateAssets(project, join(workDir, 'assets'), createVideoClient);
  for (const platform of ['ios', 'android'] as const) {
    await capture(project, resolve(workDir, 'captures', platform, id), platform);
  }
  await render(project, workDir, join(workDir, 'out'));
}

if (process.argv[1]?.endsWith('/marketing-video.ts')) {
  main(process.argv.slice(2).filter((arg) => arg !== '--')).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Marketing video failed');
    process.exitCode = 1;
  });
}
