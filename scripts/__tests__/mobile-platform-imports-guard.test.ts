import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const fixtureRoots: string[] = [];
const guardSource = resolve(import.meta.dirname, '../mobile-platform-imports-check.sh');

interface GuardOptions {
  sources?: Record<string, string>;
  grepExit?: number;
  grepError?: string;
  rgMatches?: string[];
  rgExit?: number;
  rgError?: string;
  includeRg?: boolean;
}

function runGuard(options: GuardOptions = {}) {
  const fixtureRoot = mkdtempSync(join(tmpdir(), 'boardsesh-platform-imports-'));
  fixtureRoots.push(fixtureRoot);
  const binaryDir = join(fixtureRoot, 'bin');
  const guardPath = join(fixtureRoot, 'scripts/mobile-platform-imports-check.sh');
  for (const relativeDir of ['bin', 'scripts', 'packages/mobile/src', 'packages/mobile/app', 'packages/shared']) {
    mkdirSync(join(fixtureRoot, relativeDir), { recursive: true });
  }
  copyFileSync(guardSource, guardPath);
  const requiredTools = ['dirname'];
  if (options.grepExit === undefined) {
    requiredTools.push('grep');
  }
  for (const tool of requiredTools) {
    const executable = ['/usr/bin', '/bin'].map((directory) => join(directory, tool)).find(existsSync);
    if (!executable) {
      throw new Error(`Required POSIX fixture tool ${tool} is unavailable`);
    }
    symlinkSync(executable, join(binaryDir, tool));
  }
  if (options.grepExit !== undefined) {
    writeFileSync(
      join(binaryDir, 'grep'),
      `#!/bin/sh\nprintf '%s' "$IMPORT_GUARD_TEST_GREP_ERROR" >&2\nexit "$IMPORT_GUARD_TEST_GREP_EXIT"\n`,
      { mode: 0o755 },
    );
  }
  if (options.includeRg !== false) {
    writeFileSync(
      join(binaryDir, 'rg'),
      `#!/bin/sh\nprintf '%s' "$IMPORT_GUARD_TEST_MATCHES"\nprintf '%s' "$IMPORT_GUARD_TEST_ERROR" >&2\nexit "$IMPORT_GUARD_TEST_EXIT"\n`,
      { mode: 0o755 },
    );
  }
  for (const [relativePath, contents] of Object.entries(options.sources ?? {})) {
    const sourcePath = join(fixtureRoot, relativePath);
    mkdirSync(dirname(sourcePath), { recursive: true });
    writeFileSync(sourcePath, contents);
  }
  const result = spawnSync('/bin/bash', [guardPath], {
    cwd: fixtureRoot,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: binaryDir,
      IMPORT_GUARD_TEST_GREP_EXIT: String(options.grepExit ?? 0),
      IMPORT_GUARD_TEST_GREP_ERROR: options.grepError ?? '',
      IMPORT_GUARD_TEST_MATCHES: (options.rgMatches ?? []).join('\n'),
      IMPORT_GUARD_TEST_ERROR: options.rgError ?? '',
      IMPORT_GUARD_TEST_EXIT: String(options.rgExit ?? 1),
    },
  });
  if (result.error) {
    throw result.error;
  }
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

afterEach(() => {
  for (const fixtureRoot of fixtureRoots.splice(0)) {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

describe('mobile platform import guard', () => {
  it('accepts a scan with no matches (ripgrep status 1)', () => {
    const result = runGuard();
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('are valid');
  });

  it('keeps platform files and narrowly named Vitest mocks valid', () => {
    const result = runGuard({
      sources: {
        'packages/mobile/src/view.ios.tsx': "import '@expo/ui/swift-ui/modifiers';",
        'packages/mobile/src/view.android.tsx': "import '@expo/ui/jetpack-compose';",
        'packages/mobile/src/__tests__/view.test.tsx': "vi.mock('@expo/ui/swift-ui');",
      },
    });
    expect(result.status).toBe(0);
  });

  it.each([
    { name: 'SwiftUI', sourcePath: 'packages/mobile/src/view.tsx', moduleSpecifier: '@expo/ui/swift-ui' },
    { name: 'Compose', sourcePath: 'packages/mobile/app/route.tsx', moduleSpecifier: '@expo/ui/jetpack-compose' },
    {
      name: 'production modules in test folders',
      sourcePath: 'packages/mobile/src/__tests__/production.tsx',
      moduleSpecifier: '@expo/ui/swift-ui',
    },
  ])('rejects misplaced $name imports', ({ sourcePath, moduleSpecifier }) => {
    const result = runGuard({ sources: { [sourcePath]: `import '${moduleSpecifier}';` } });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(sourcePath);
  });

  it('keeps the established Gorhom web shim entry and implementation files valid', () => {
    const result = runGuard({
      rgExit: 0,
      rgMatches: [
        'packages/mobile/metro.config.js',
        'packages/mobile/src/web-shims/bottom-sheet.tsx',
        'packages/mobile/src/web-shims/sheet-dialog.tsx',
      ],
    });
    expect(result.status).toBe(0);
  });

  it.each(['packages/shared/sheets/src/view.web.tsx', 'packages/mobile/src/web-shims/another-sheet.tsx'])(
    'rejects a Gorhom import outside the established shim: %s',
    (sourcePath) => {
      const result = runGuard({ rgExit: 0, rgMatches: [sourcePath] });
      expect(result.status).toBe(1);
      expect(result.stdout).toContain(sourcePath);
    },
  );

  it('propagates grep inspection errors without claiming success', () => {
    const result = runGuard({ grepExit: 2, grepError: 'simulated grep failure' });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('simulated grep failure');
    expect(result.stdout).not.toContain('are valid');
  });

  it('fails visibly when ripgrep is unavailable', () => {
    const result = runGuard({ includeRg: false });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('ripgrep');
    expect(result.stdout).not.toContain('are valid');
  });

  it('propagates scan errors even when stdout contains an allowed match', () => {
    const result = runGuard({
      rgExit: 2,
      rgMatches: ['packages/mobile/metro.config.js'],
      rgError: 'simulated scan failure',
    });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('simulated scan failure');
    expect(result.stdout).not.toContain('are valid');
  });
});
