import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { valid } from 'semver';

// Keep this explicit: the app's compatibility adapters and board catalog aren't portable.
export const blePackages = [
  '@boardsesh/ble-core',
  '@boardsesh/aurora-ble-protocol',
  '@boardsesh/kilter-ble-protocol',
  '@boardsesh/moonboard-ble-protocol',
  '@boardsesh/quantum-ble-protocol',
  '@boardsesh/wled-ble-protocol',
  '@boardsesh/woods-ble-protocol',
] as const;

type WorkspaceManifest = {
  name: string;
  license: string;
  exports: Record<string, { import: string }>;
  dependencies?: Record<string, string>;
};

function versionFor(name: string, versions: Record<string, string>) {
  if (!blePackages.some((pkg) => pkg === name) || valid(versions[name]) !== versions[name]) {
    throw new Error(`Missing or invalid portable BLE version for ${name}`);
  }
  return versions[name];
}

// Only the tarball uses compiled entry points. Keep the monorepo's TS exports and
// workspace dependency ranges intact for Metro, local development, and typechecking.
export function bleManifest(manifest: WorkspaceManifest, versions: Record<string, string>) {
  const entryPoints = Object.entries(manifest.exports).map(([subpath, source]) => {
    const entry = subpath === '.' ? 'index' : subpath.slice(2);
    if (!/^[a-z0-9-]+$/.test(entry) || source.import !== `./src/${entry}.ts`) {
      throw new Error(`Unsupported BLE entry point: ${manifest.name} ${subpath}`);
    }
    const js = `./dist/${entry}.js`;
    return [subpath, { types: `./dist/${entry}.d.ts`, import: js, default: js }];
  });
  const dependencies = Object.keys(manifest.dependencies ?? {}).map((name) => [name, `^${versionFor(name, versions)}`]);
  const directory = `packages/shared/${manifest.name.split('/')[1]}`;
  return {
    name: manifest.name,
    homepage: `https://github.com/boardsesh/boardsesh/blob/main/${directory}/README.md`,
    version: versionFor(manifest.name, versions),
    license: manifest.license,
    repository: {
      type: 'git',
      url: 'git+https://github.com/boardsesh/boardsesh.git',
      directory,
    },
    type: 'module',
    main: './dist/index.js',
    types: './dist/index.d.ts',
    exports: Object.fromEntries(entryPoints),
    dependencies: Object.fromEntries(dependencies),
  };
}

export async function packBle(outputDir: string, versions: Record<string, string>): Promise<void> {
  await mkdir(outputDir, { recursive: true });
  const stage = await mkdtemp(join(tmpdir(), 'boardsesh-ble-pack-'));
  try {
    const payloads = [];
    for (const name of blePackages) {
      const directory = name.split('/')[1];
      const root = join('packages/shared', directory);
      const manifest: WorkspaceManifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
      if (manifest.name !== name) {
        throw new Error(`Unexpected package name in ${root}`);
      }
      const metadata = bleManifest(manifest, versions);
      const payload = join(stage, directory);
      const entries = Object.values(manifest.exports).map((entry) => entry.import);
      execFileSync(
        'vp',
        [
          'pack',
          ...entries,
          '--no-config',
          '--dts',
          '--target',
          'es2022',
          '--platform',
          'neutral',
          '--out-dir',
          join(payload, 'dist'),
        ],
        { cwd: root, stdio: 'inherit' },
      );
      // Source maps contain host-specific paths and would break checksum retries.
      for (const filename of await readdir(join(payload, 'dist'))) {
        if (!/\.(?:js|d\.ts)$/.test(filename)) {
          throw new Error(`Unexpected BLE build output: ${name}/${filename}`);
        }
      }
      const files = ['README.md', 'LICENSE'];
      if (name !== '@boardsesh/ble-core') {
        files.push('docs');
      }
      if (name === '@boardsesh/wled-ble-protocol') {
        files.push('test-vectors.json');
      }
      for (const file of files) {
        await cp(join(root, file), join(payload, file), { recursive: true });
      }
      await writeFile(join(payload, 'package.json'), `${JSON.stringify(metadata, null, 2)}\n`);
      payloads.push(payload);
    }
    // npm pack normalizes mtimes and archive ordering, including on retries.
    execFileSync(
      'vp',
      [
        'exec',
        'npm',
        'pack',
        '--ignore-scripts',
        '--loglevel=warn',
        '--offline',
        '--cache',
        join(stage, 'cache'),
        '--pack-destination',
        outputDir,
        ...payloads,
      ],
      {
        stdio: 'inherit',
      },
    );
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

// Install only the tarballs in a clean consumer. Offline mode catches an
// unsatisfied dependency without silently falling back to an older npm release.
export async function smokeBle(outputDir: string, versions: Record<string, string>): Promise<void> {
  const consumer = await mkdtemp(join(tmpdir(), 'boardsesh-ble-consumer-'));
  try {
    const archives = blePackages.map((name) =>
      join(outputDir, `boardsesh-${name.split('/')[1]}-${versionFor(name, versions)}.tgz`),
    );
    await writeFile(join(consumer, 'package.json'), '{"private":true}\n');
    execFileSync(
      'vp',
      [
        'exec',
        'npm',
        'install',
        '--prefix',
        consumer,
        '--cache',
        join(consumer, 'cache'),
        '--offline',
        '--no-audit',
        '--no-fund',
        '--ignore-scripts',
        ...archives,
      ],
      { stdio: 'inherit' },
    );
    await writeFile(
      join(consumer, 'smoke.mts'),
      `
      import { connectBoard, type BoardBleProtocol } from '@boardsesh/ble-core';
      import { createAuroraProtocol } from '@boardsesh/aurora-ble-protocol';
      import { createKilterProtocol } from '@boardsesh/kilter-ble-protocol';
      import { createMoonboardProtocol } from '@boardsesh/moonboard-ble-protocol';
      import { createQuantumBleProtocol } from '@boardsesh/quantum-ble-protocol';
      import { createWledBleProtocol } from '@boardsesh/wled-ble-protocol';
      import { createWledCommandDriver } from '@boardsesh/wled-ble-protocol/lighting';
      import { createWoodsProtocol } from '@boardsesh/woods-ble-protocol';
      const protocols: BoardBleProtocol[] = [
        createAuroraProtocol(), createKilterProtocol(), createMoonboardProtocol(),
        createQuantumBleProtocol({ expectedModelId: 'xl' }), createWledBleProtocol(), createWoodsProtocol({ size: '12x12' }),
      ];
      if (protocols.some(protocol => typeof protocol.open !== 'function') ||
          typeof connectBoard !== 'function' || typeof createWledCommandDriver !== 'function') {
        throw new Error('Missing BLE entry point');
      }
    `,
    );
    execFileSync(
      'vp',
      [
        'exec',
        'tsc',
        '--ignoreConfig',
        '--target',
        'es2022',
        '--module',
        'nodenext',
        '--strict',
        join(consumer, 'smoke.mts'),
      ],
      { stdio: 'inherit' },
    );
    execFileSync(process.execPath, [join(consumer, 'smoke.mjs')], { cwd: consumer, stdio: 'inherit' });
  } finally {
    await rm(consumer, { recursive: true, force: true });
  }
}
