/// <reference types="node" />

import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const executeFile = promisify(execFile);
const repository = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const installedSwiftUiSource = join(repository, 'packages/mobile/node_modules/@expo/ui/ios/RNHostView.swift');
export const swiftUiSizeScenarios = [
  'animation-inline',
  'lifecycle-wiring',
  'latest-size',
  'duplicate-size',
  'latest-backtrack',
  'drain-report-race',
  'proxy-replacement',
  'missing-callback',
  'disappear-cancel',
  'remount-generation',
  'delivered-remount',
  'independent-reporters',
  'stopped-reporter-late-frame',
  'deallocation',
  'reentrant-callback',
  'same-size-reentry',
  'off-main-stress',
] as const;

/** Match braces in actual Swift while ignoring strings and comments. */
export function swiftDeclaration(source: string, declaration: string): string {
  const start = source.indexOf(declaration);
  if (start < 0) {
    throw new Error(`Missing installed Swift declaration: ${declaration}`);
  }
  const opening = source.indexOf('{', start);
  if (opening < 0) {
    throw new Error(`Missing Swift declaration body: ${declaration}`);
  }
  let depth = 0;
  let commentDepth = 0;
  let quoted = false;
  let lineComment = false;
  for (let position = opening; position < source.length; position++) {
    const character = source[position];
    const following = source[position + 1];
    if (lineComment) {
      lineComment = character !== '\n';
    } else if (commentDepth) {
      if (character === '/' && following === '*') {
        commentDepth++;
        position++;
      } else if (character === '*' && following === '/') {
        commentDepth--;
        position++;
      }
    } else if (quoted) {
      if (character === '\\') {
        position++;
      } else if (character === '"') {
        quoted = false;
      }
    } else if (character === '/' && following === '/') {
      lineComment = true;
      position++;
    } else if (character === '/' && following === '*') {
      commentDepth = 1;
      position++;
    } else if (character === '"') {
      quoted = true;
    } else if (character === '{') {
      depth++;
    } else if (character === '}' && --depth === 0) {
      return source.slice(start, position + 1);
    }
  }
  throw new Error(`Unclosed installed Swift declaration: ${declaration}`);
}

function contents(block: string): string {
  return block.slice(block.indexOf('{') + 1, -1).trim();
}

export function buildSwiftUiSizeProbe(source: string, fixture: string): string {
  const reporter = swiftDeclaration(source, 'private struct AnimatedSizeReporter:');
  const body = swiftDeclaration(reporter, 'func body(content: Content)');
  const change = contents(swiftDeclaration(body, '.onChange(of: size)'));
  const parameter = change.match(/^([A-Za-z_][A-Za-z_0-9]*)\s+in\b/);
  const changeBody = parameter ? change.slice(parameter[0].length) : change.replaceAll('$0', 'newValue');
  const lifecycle = [
    `@MainActor func appeared() { ${contents(swiftDeclaration(body, '.onAppear'))} }`,
    `@MainActor func changed(_ ${parameter?.[1] ?? 'newValue'}: CGSize) { ${changeBody} }`,
    // Old source deliberately compiles without a teardown API, then fails on
    // behavior. Do not turn a missing patch into a missing-method compile test.
    `@MainActor func disappeared() { ${body.includes('.onDisappear') ? contents(swiftDeclaration(body, '.onDisappear')) : ''} }`,
  ].join('\n');
  const replacements = {
    '// INSERT_REPORTED_SIZE': swiftDeclaration(source, 'private final class ReportedSize'),
    '// INSERT_ANIMATABLE_DATA': swiftDeclaration(reporter, 'var animatableData:'),
    '// INSERT_REPORT_METHOD': swiftDeclaration(reporter, 'private func report('),
    '// INSERT_LIFECYCLE': lifecycle,
  };
  let harness = fixture;
  for (const [marker, replacement] of Object.entries(replacements)) {
    if (!harness.includes(marker)) {
      throw new Error(`Missing native probe insertion marker: ${marker}`);
    }
    harness = harness.replace(marker, replacement);
  }
  return harness;
}

export async function compileSwiftUiSizeProbe(sourcePath: string, scratch: string): Promise<string> {
  const [source, fixture] = await Promise.all([
    readFile(sourcePath, 'utf8'),
    readFile(new URL('./__tests__/fixtures/swiftui-size-reentrancy.swift', import.meta.url), 'utf8'),
  ]);
  const harnessPath = join(scratch, 'main.swift');
  const executable = join(scratch, 'swiftui-size-reentrancy');
  await writeFile(harnessPath, buildSwiftUiSizeProbe(source, fixture));
  await executeFile(
    'xcrun',
    [
      'swiftc',
      '-swift-version',
      '5',
      '-module-cache-path',
      join(scratch, 'swift-cache'),
      harnessPath,
      '-o',
      executable,
    ],
    { timeout: 120_000, maxBuffer: 2 * 1024 * 1024, env: { ...process.env, TMPDIR: scratch } },
  );
  return executable;
}

export async function runSwiftUiSizeScenario(executable: string, scenario: string): Promise<string> {
  const { stdout } = await executeFile(executable, [scenario], { timeout: 15_000, maxBuffer: 1024 * 1024 });
  return stdout;
}

async function main() {
  const argumentsList = process.argv.slice(2);
  let sourcePath = installedSwiftUiSource;
  let scenarios: readonly string[] = swiftUiSizeScenarios;
  for (let index = 0; index < argumentsList.length; index += 2) {
    const option = argumentsList[index];
    const argument = argumentsList[index + 1];
    if (!argument || (option !== '--source' && option !== '--scenario')) {
      throw new Error('Usage: check-swiftui-size-native.ts [--source RNHostView.swift] [--scenario NAME]');
    }
    if (option === '--source') {
      sourcePath = resolve(argument);
    } else if (swiftUiSizeScenarios.includes(argument as (typeof swiftUiSizeScenarios)[number])) {
      scenarios = [argument];
    } else {
      throw new Error(`Unknown SwiftUI size scenario: ${argument}`);
    }
  }
  const scratchRoot = join(repository, '.boardsesh/swiftui-size-native');
  await mkdir(scratchRoot, { recursive: true });
  const scratch = await mkdtemp(join(scratchRoot, 'probe-'));
  try {
    const executable = await compileSwiftUiSizeProbe(sourcePath, scratch);
    for (const scenario of scenarios) {
      process.stdout.write(await runSwiftUiSizeScenario(executable, scenario));
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
