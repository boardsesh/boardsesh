/// <reference types="node" />

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

// Run with vp exec tsx scripts/check-gesture-cancellation-native.ts.
// Set KOTLIN_COMPILER_CLASSPATH to the Kotlin compiler/runtime jars when kotlinc
// is not on PATH (Android developers can use their existing Gradle cache).
// KOTLIN_STDLIB_PATH is required with an embeddable compiler classpath.
// The Android CI runner supplies kotlinc on PATH.
const mobileRequire = createRequire(new URL('../packages/mobile/package.json', import.meta.url));
const handlerPackage = dirname(mobileRequire.resolve('react-native-gesture-handler/package.json'));
const sourcePath =
  process.env.GESTURE_HANDLER_SOURCE_PATH ??
  join(handlerPackage, 'android/src/main/java/com/swmansion/gesturehandler/core/GestureHandler.kt');
const source = readFileSync(sourcePath, 'utf8');

function kotlinMethod(declaration: string): string {
  const start = source.indexOf(declaration);
  if (start < 0) {
    throw new Error(`Missing installed Kotlin declaration: ${declaration}`);
  }
  const opening = source.indexOf('{', start);
  let depth = 1;
  for (let position = opening + 1; position < source.length; position++) {
    if (source[position] === '{') {
      depth++;
    }
    if (source[position] === '}' && --depth === 0) {
      return source.slice(start, position + 1);
    }
  }
  throw new Error(`Unclosed installed Kotlin declaration: ${declaration}`);
}

const temporaryDirectory = mkdtempSync(join(tmpdir(), 'boardsesh-gesture-cancellation-'));
try {
  const fixture = readFileSync(new URL('./__tests__/fixtures/gesture-cancellation.kt', import.meta.url), 'utf8');
  const methods = ['private fun moveToState(', 'fun cancel()', 'fun fail()', 'fun end()'].map(kotlinMethod).join('\n');
  const harnessPath = join(temporaryDirectory, 'GestureCancellation.kt');
  const executable = join(temporaryDirectory, 'gesture-cancellation.jar');
  writeFileSync(harnessPath, fixture.replace('// INSERT_INSTALLED_METHODS', methods));
  const compilerClasspath = process.env.KOTLIN_COMPILER_CLASSPATH;
  const standardLibrary = process.env.KOTLIN_STDLIB_PATH;
  let runtimeClasspath = executable;
  const options = { timeout: 120_000, maxBuffer: 1024 * 1024, encoding: 'utf8' as const };
  if (compilerClasspath) {
    if (!standardLibrary) {
      throw new Error('Set KOTLIN_STDLIB_PATH with KOTLIN_COMPILER_CLASSPATH');
    }
    execFileSync(
      'java',
      [
        '-cp',
        compilerClasspath,
        'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler',
        '-no-stdlib',
        '-no-reflect',
        '-classpath',
        standardLibrary,
        harnessPath,
        '-d',
        executable,
      ],
      options,
    );
    runtimeClasspath = [executable, standardLibrary].join(delimiter);
  } else {
    execFileSync('kotlinc', [harnessPath, '-include-runtime', '-d', executable], options);
  }
  for (const scenario of ['reentrant-fail', 'reentrant-end', 'reentrant-cancel', 'ordinary-cancel', 'no-pointers']) {
    const stdout = execFileSync('java', ['-cp', runtimeClasspath, 'GestureCancellationKt', scenario], options);
    process.stdout.write(stdout);
  }
} finally {
  rmSync(temporaryDirectory, { recursive: true, force: true });
}
