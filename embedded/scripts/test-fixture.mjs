#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const testRoot = join(repositoryRoot, 'embedded/test');
const unityRoot = join(testRoot, '.pio/libdeps/native/Unity/src');
const genericMocks = join(testRoot, 'lib/mocks/src');
const sanitize = process.argv.includes('--sanitize');
const unknownArguments = process.argv.slice(2).filter((argument) => argument !== '--sanitize');
if (unknownArguments.length > 0) throw new Error(`Unknown fixture test argument: ${unknownArguments.join(', ')}`);
if (!existsSync(join(unityRoot, 'unity.c'))) {
  throw new Error('Unity is missing. Run vp exec pio pkg install -d embedded/test -e native first.');
}

const compilerC = process.env.CC || 'cc';
const compilerCpp = process.env.CXX || 'c++';
const warningFlags = ['-Wall', '-Wextra', '-Werror'];
const sanitizerFlags = sanitize ? ['-fsanitize=address,undefined', '-fno-omit-frame-pointer'] : [];
const buildDirectory = mkdtempSync(join(tmpdir(), 'boardsesh-fixture-tests-'));

function run(command, argumentsList) {
  const result = spawnSync('vp', ['exec', command, ...argumentsList], {
    cwd: repositoryRoot,
    stdio: 'inherit',
    env: process.env,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed (${result.signal || result.status})`);
}

function compileSuite(name, sources, includeFlags, extraFlags = [], unity = true) {
  const objects = sources.map((source, index) => {
    const objectPath = join(buildDirectory, `${name}-${index}.o`);
    // The existing MoonBoard parser compares Arduino String length to its int
    // cursor. Keep that narrow legacy warning out of the new harness's gate.
    const legacyFlags = source.endsWith('/moonboard_protocol.cpp') ? ['-Wno-sign-compare'] : [];
    run(compilerCpp, [
      '-std=c++17', '-O1', '-g', ...warningFlags, ...sanitizerFlags,
      ...includeFlags, ...extraFlags, ...legacyFlags, '-c', source, '-o', objectPath,
    ]);
    return objectPath;
  });
  if (unity) objects.push(join(buildDirectory, 'unity.o'));
  const executable = join(buildDirectory, name);
  run(compilerCpp, [...sanitizerFlags, ...objects, '-o', executable]);
  console.log(`[fixture-tests] ${name}`);
  run(executable, []);
  return executable;
}

// Read the real gym logging flags, including inherited defaults and unflags.
// The regression must fail if production stops including the override header
// or accidentally restores inherited Arduino INFO logging.
function gymLoggingFlags() {
  const project = join(repositoryRoot, 'embedded/projects/board-controller');
  const sections = new Map();
  let section;
  let option;
  for (const rawLine of readFileSync(join(project, 'platformio.ini'), 'utf8').split('\n')) {
    const line = rawLine.split(';')[0].trim();
    if (!line) continue;
    const heading = line.match(/^\[([^\]]+)\]$/);
    if (heading) { section = heading[1]; sections.set(section, new Map()); option = undefined; continue; }
    const assignment = rawLine.match(/^(\w+)\s*=\s*(.*)$/);
    if (assignment) {
      option = assignment[1];
      sections.get(section)?.set(option, assignment[2].trim());
    } else if (option) {
      sections.get(section).set(option, `${sections.get(section).get(option)}\n${line}`);
    }
  }
  function expand(sectionName, optionName) {
    const content = sections.get(sectionName)?.get(optionName) ?? '';
    return content.replace(/\$\{([^}]+)\.([^}.]+)\}/g, (_match, parent, key) => expand(parent, key));
  }
  const excluded = new Set(expand('env:waveshare-amoled-gym', 'build_unflags').split('\n').map((line) => line.trim()));
  const flags = [];
  for (const line of expand('env:waveshare-amoled-gym', 'build_flags').split('\n').map((entry) => entry.trim())) {
    if (excluded.has(line)) continue;
    if (/^-D (CORE_DEBUG_LEVEL|CONFIG_NIMBLE_CPP_LOG_LEVEL)=/.test(line)) flags.push(...line.split(/\s+/));
    if (line === '-include src/gym/qa_logging.h') flags.push('-include', join(project, 'src/gym/qa_logging.h'));
  }
  return flags;
}

try {
  run(compilerC, [
    '-std=c11', '-O1', '-g', ...warningFlags, ...sanitizerFlags,
    '-I', unityRoot, '-c', join(unityRoot, 'unity.c'), '-o', join(buildDirectory, 'unity.o'),
  ]);
  const quantumRoot = join(repositoryRoot, 'embedded/libs/quantum-protocol/src');
  const quantumSource = join(quantumRoot, 'quantum_protocol.cpp');
  const quantumTest = compileSuite('quantum', [
    join(testRoot, 'test_fixture_quantum/test_fixture_quantum.cpp'),
    quantumSource,
  ], ['-I', quantumRoot, '-I', unityRoot]);
  run('node', ['--import', 'tsx', join(testRoot, 'test_fixture_quantum/roundtrip.mjs'), quantumTest]);
  const bleMocks = join(testRoot, 'test_fixture_ble/mocks');
  const bleSources = [
    join(testRoot, 'test_fixture_ble/test_fixture_ble.cpp'),
    quantumSource,
    join(repositoryRoot, 'embedded/libs/aurora-protocol/src/aurora_protocol.cpp'),
    join(repositoryRoot, 'embedded/libs/moonboard-protocol/src/moonboard_protocol.cpp'),
    join(repositoryRoot, 'embedded/libs/log-buffer/src/log_buffer.cpp'),
    join(genericMocks, 'Arduino.cpp'),
  ];
  const bleIncludes = [
    '-I', bleMocks,
    '-I', quantumRoot,
    '-I', join(repositoryRoot, 'embedded/projects/board-controller/src/gym'),
    '-I', join(repositoryRoot, 'embedded/libs/aurora-protocol/src'),
    '-I', join(repositoryRoot, 'embedded/libs/moonboard-protocol/src'),
    '-I', join(repositoryRoot, 'embedded/libs/led-controller/src'),
    '-I', join(repositoryRoot, 'embedded/libs/log-buffer/src'),
    '-isystem', genericMocks,
  ];
  const bleFlags = ['-include', join(bleMocks, 'Arduino.h')];
  compileSuite('ble', bleSources, bleIncludes, bleFlags, false);
  compileSuite('ble-qbb', bleSources, bleIncludes, [...bleFlags, '-DGYM_FIXTURE_QUANTUM_QBB=1'], false);
  compileSuite('buttons', [join(testRoot, 'test_fixture_buttons/test_fixture_buttons.cpp')], [
    '-I', join(testRoot, 'test_fixture_buttons/mocks'), '-I', unityRoot,
  ]);
  compileSuite('cache', [join(testRoot, 'test_fixture_cache/test_fixture_cache.cpp')], ['-I', unityRoot]);
  compileSuite('client', [join(testRoot, 'test_fixture_client/test_fixture_client.cpp')], [
    '-I', join(testRoot, 'test_fixture_client/mocks'), '-I', unityRoot,
  ]);
  compileSuite('geometry', [join(testRoot, 'test_amoled_preview/test_amoled_preview.cpp')], ['-I', unityRoot]);
  compileSuite('qa-logging', [join(testRoot, 'test_fixture_qa_logging/test_fixture_qa_logging.cpp')], [
    '-I', join(testRoot, 'test_fixture_qa_logging/mocks'),
  ], ['-D', 'CONFIG_BT_NIMBLE_LOG_LEVEL=5', ...gymLoggingFlags()], false);
  compileSuite('qa-output', [join(testRoot, 'test_fixture_qa_output/test_fixture_qa_output.cpp')], [], [], false);
  console.log(`[fixture-tests] All nine suites passed${sanitize ? ' with address/undefined sanitizers' : ''}.`);
} finally {
  rmSync(buildDirectory, { recursive: true, force: true });
}
