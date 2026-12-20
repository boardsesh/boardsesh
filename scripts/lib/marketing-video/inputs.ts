import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { loadProject, readProjectText, validateVideoId, type Project } from './project';
import { sha256 } from './storage';

export const projectsRoot = 'marketing/videos';
export const workDir = '.boardsesh/marketing-videos';

export function changedIds(files: string[]) {
  const ids = new Set<string>();
  for (const file of files) {
    if (!file.startsWith(projectsRoot + '/')) {
      continue;
    }
    const [id, ...parts] = file.slice(projectsRoot.length + 1).split('/');
    if (!parts.length) {
      throw new Error('Place each video in its own project folder under marketing/videos/.');
    }
    ids.add(validateVideoId(id));
  }
  return [...ids].sort();
}

export function checkedSha(sha: string) {
  if (!/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error('Expected an immutable Git commit');
  }
  return sha;
}

function git(...args: string[]) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
}

// Read Git objects as data. Never install, import or check out a contributor's
// files in the trusted workflow. Reject links, submodules and binary additions.
export function readProjects(revision: string, ids: string[], destination: string) {
  const projects: Project[] = [];
  const posts = new Set<string>();
  for (const id of ids) {
    const root = join(projectsRoot, validateVideoId(id));
    const entries = git('ls-tree', '-rzl', checkedSha(revision), '--', root).split('\0').filter(Boolean);
    if (entries.length === 0) {
      continue;
    } // Deleted folder, nothing to publish.
    if (entries.length > 250) {
      throw new Error('Too many project files in ' + id);
    }
    const dir = join(destination, id);
    for (const entry of entries) {
      const match = /^100644 blob ([a-f0-9]{40}) +(\d+)\t(.+)$/.exec(entry);
      const relative = match?.[3].slice(root.length + 1);
      if (
        !match ||
        !relative ||
        Number(match[2]) > 256 * 1024 ||
        !/^(?:video\.toml|assets\.json|[A-Za-z0-9_-]+\.(?:md|txt)|scenes\/[A-Za-z0-9_-]+\.js)$/.test(relative)
      ) {
        throw new Error('Only small, plain project files are allowed in ' + id + '. Use video:add for media.');
      }
      const path = join(dir, relative);
      mkdirSync(dirname(path), { recursive: true });
      const source = git('cat-file', 'blob', match[1]);
      if (source.includes('\0')) {
        throw new Error('Unexpected binary project file');
      }
      writeFileSync(path, source, { flag: 'wx' });
    }
    const project = loadProject(dir);
    if (project.instagram) {
      if (posts.has(project.instagram.postId)) {
        throw new Error('Duplicate Instagram post ID');
      }
      posts.add(project.instagram.postId);
    }
    projects.push(project);
  }
  return projects;
}

export function fingerprint(project: Project) {
  const { scenes, format, music, assets } = project;
  const scripts = scenes.flatMap((scene) =>
    scene.type === 'custom' ? [readProjectText(project.dir, scene.file)] : [],
  );
  return sha256(JSON.stringify({ format, music, scenes, assets, scripts }));
}

// Include native and JS sources when caching screen recordings. Changes to
// the caption, music or titles alone don't invalidate a take.
export function captureFingerprint(project: Project, revision: string) {
  const appScenes = project.scenes.flatMap((scene, index) => (scene.type === 'app' ? [{ index, scene }] : []));
  if (!appScenes.length) {
    return '';
  }
  const inputs = git(
    'ls-tree',
    checkedSha(revision),
    '--',
    'packages/mobile',
    'packages/shared',
    'packages/shared-schema',
    'packages/board-constants',
    'packages/board-renderer',
    'scripts/marketing-video-record.ts',
    'scripts/mobile-screenshots.ts',
    'scripts/mobile-android-apk.ts',
    'scripts/lib',
    'patches',
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'vite.config.ts',
  );
  return sha256(JSON.stringify({ appScenes, inputs }));
}

export function prProjectIds(base: string) {
  return changedIds(
    git('diff', '--name-only', '--no-renames', '-z', checkedSha(base) + '...HEAD', '--', projectsRoot).split('\0'),
  );
}

export function renderIdentity(project: Project, revision: string) {
  return { id: project.id, inputs: sha256(fingerprint(project) + captureFingerprint(project, revision)) };
}
