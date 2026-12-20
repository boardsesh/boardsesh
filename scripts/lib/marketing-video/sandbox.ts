import { execFileSync } from 'node:child_process';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { type S3Client } from '@aws-sdk/client-s3';
import { MAX_VIDEO_BYTES, type Project } from './project';
import { hydrateAssets } from './storage';

const mount = (source: string, target: string, mode = 'ro') => ['-v', resolve(source) + ':' + target + ':' + mode];

export async function renderOffline(client: S3Client, project: Project, root: string) {
  // No host environment, GitHub commands, network, Docker socket, checkout
  // credentials or shared writeable paths reach custom scene code.
  const input = mkdtempSync(join(root, 'input-'));
  const output = mkdtempSync(join(root, 'output-'));
  try {
    await hydrateAssets(project, join(input, 'assets'), () => client);
    for (const [index, scene] of project.scenes.entries()) {
      if (scene.type !== 'app') {
        continue;
      }
      const path = join(process.env.RUNNER_TEMP!, 'video-takes', 'takes-' + scene.platform, project.id, index + '.mp4');
      const dest = join(input, 'captures', scene.platform, project.id, index + '.mp4');
      if (realpathSync(path) !== path || !lstatSync(path).isFile()) {
        throw new Error('Invalid capture artifact');
      }
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(path, dest);
    }
    const target = join(output, project.id + '.mp4');
    const sandboxEnv = { PATH: process.env.PATH, HOME: process.env.HOME };
    execFileSync(
      'docker',
      [
        'run',
        '--rm',
        '--network=none',
        '--cap-drop=ALL',
        '--security-opt=no-new-privileges',
        '--read-only',
        '--tmpfs',
        '/tmp:rw,size=2g',
        '--shm-size=1g',
        '--pids-limit=512',
        '--user',
        process.getuid!() + ':' + process.getgid!(),
        '-e',
        'HOME=/tmp',
        ...['scripts', 'node_modules', 'packages/shared/velvet-tokens', 'marketing/showcase-video/fonts'].flatMap(
          (path) => mount(path, '/app/' + path),
        ),
        ...mount(input, '/input'),
        ...mount(project.dir, '/projects/' + project.id),
        ...mount(output, '/output', 'rw'),
        'boardsesh-video-render',
        project.id,
      ],
      { env: sandboxEnv, stdio: ['ignore', 'ignore', 'pipe'], timeout: 3600_000 },
    );
    if (!lstatSync(target).isFile() || lstatSync(target).size > MAX_VIDEO_BYTES) {
      throw new Error('Unexpected render output');
    }
    return readFileSync(target);
  } finally {
    rmSync(input, { recursive: true, force: true });
    rmSync(output, { recursive: true, force: true });
  }
}
