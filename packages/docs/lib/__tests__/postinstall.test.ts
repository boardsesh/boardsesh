import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const manifest = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../package.json'), 'utf8')) as {
  scripts: { postinstall: string };
};

describe('docs install source generation', () => {
  it.skipIf(process.platform === 'win32')(
    'skips manifest-only Docker installs and propagates generator failures',
    () => {
      const directory = mkdtempSync(join(tmpdir(), 'docs-install-'));
      try {
        const binaryDirectory = join(directory, 'bin');
        mkdirSync(binaryDirectory);
        writeFileSync(join(binaryDirectory, 'fumadocs-mdx'), '#!/usr/bin/env node\nprocess.exit(23);\n', {
          mode: 0o755,
        });
        const runInstall = () =>
          spawnSync(manifest.scripts.postinstall, {
            cwd: directory,
            shell: true,
            env: { ...process.env, PATH: `${binaryDirectory}${delimiter}${process.env.PATH ?? ''}` },
            encoding: 'utf8',
          });
        expect(runInstall().status).toBe(0);
        writeFileSync(join(directory, 'source.config.ts'), 'export default {};\n');
        expect(runInstall().status).toBe(23);
        writeFileSync(join(binaryDirectory, 'fumadocs-mdx'), '#!/usr/bin/env node\nprocess.exit(0);\n', {
          mode: 0o755,
        });
        expect(runInstall().status).toBe(0);
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );
});
