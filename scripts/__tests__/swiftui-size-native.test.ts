/// <reference types="node" />

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildSwiftUiSizeProbe,
  compileSwiftUiSizeProbe,
  installedSwiftUiSource,
  runSwiftUiSizeScenario,
  swiftDeclaration,
  swiftUiSizeScenarios,
} from '../check-swiftui-size-native';

describe('SwiftUI size native probe extraction', () => {
  it('preserves actual code while ignoring nested comment and string braces', () => {
    const actual = 'private func report() { /* } /* { */ } */ let label = "}"; if true { send() } // }\n}';
    expect(swiftDeclaration(`${actual}\nfunc unrelated() {}`, 'private func report(')).toBe(actual);
  });

  it('refuses missing or truncated installed declarations', () => {
    expect(() => swiftDeclaration('unrelated', 'private final class ReportedSize')).toThrow('Missing installed');
    expect(() => swiftDeclaration('class ReportedSize { if true { }', 'class ReportedSize')).toThrow('Unclosed');
  });

  it('inserts the actual setter, report function, and lifecycle closures', async () => {
    const source = await readFile(installedSwiftUiSource, 'utf8');
    const fixture = await readFile(new URL('./fixtures/swiftui-size-reentrancy.swift', import.meta.url), 'utf8');
    const harness = buildSwiftUiSizeProbe(source, fixture);
    const reporter = swiftDeclaration(source, 'private struct AnimatedSizeReporter:');
    expect(harness).toContain(swiftDeclaration(source, 'private final class ReportedSize'));
    expect(harness).toContain(swiftDeclaration(reporter, 'var animatableData:'));
    expect(harness).toContain(swiftDeclaration(reporter, 'private func report('));
    expect(harness).not.toContain('// INSERT_');
    expect(harness).toContain('func appeared()');
    expect(harness).toContain('func changed(');
    expect(harness).toContain('func disappeared()');
  });
});

describe.skipIf(process.platform !== 'darwin')('installed SwiftUI size publication boundary', () => {
  let scratch: string | undefined;
  let executable: string;

  beforeAll(async () => {
    const root = resolve('.boardsesh/swiftui-size-native');
    await mkdir(root, { recursive: true });
    scratch = await mkdtemp(join(root, 'vitest-'));
    executable = await compileSwiftUiSizeProbe(installedSwiftUiSource, scratch);
  }, 150_000);

  afterAll(async () => {
    if (scratch) {
      await rm(scratch, { recursive: true, force: true });
    }
  });

  async function compileMutation(transform: (source: string) => string): Promise<string> {
    if (!scratch) {
      throw new Error('Native probe scratch directory was not initialized');
    }
    const directory = await mkdtemp(join(scratch, 'mutation-'));
    const sourcePath = join(directory, 'RNHostView.swift');
    await writeFile(sourcePath, transform(await readFile(installedSwiftUiSource, 'utf8')));
    return compileSwiftUiSizeProbe(sourcePath, directory);
  }

  it.each(swiftUiSizeScenarios)(
    '%s preserves native size-reporting guarantees',
    async (scenario) => {
      expect((await runSwiftUiSizeScenario(executable, scenario)).trim()).toBe(`PASS ${scenario}`);
    },
    20_000,
  );

  it('detects inline publishing introduced at the actual report boundary', async () => {
    const mutated = await compileMutation((source) => {
      const reporter = swiftDeclaration(source, 'private struct AnimatedSizeReporter:');
      return source.replace(
        swiftDeclaration(reporter, 'private func report('),
        'private func report(_ size: CGSize) { shadowNodeProxy.setViewSize?(size) }',
      );
    });
    await expect(runSwiftUiSizeScenario(mutated, 'animation-inline')).rejects.toThrow(
      'animatableData setter published inline during layout',
    );
  }, 150_000);

  it('detects cancellation removed from the actual onDisappear closure', async () => {
    const mutated = await compileMutation((source) => {
      const reporter = swiftDeclaration(source, 'private struct AnimatedSizeReporter:');
      const body = swiftDeclaration(reporter, 'func body(content: Content)');
      return source.replace(swiftDeclaration(body, '.onDisappear'), '.onDisappear {}');
    });
    await expect(runSwiftUiSizeScenario(mutated, 'lifecycle-wiring')).rejects.toThrow(
      'onDisappear did not cancel pending publication',
    );
  }, 150_000);

  it('detects latest-size loss when drain and delivery recording use separate locks', async () => {
    const mutated = await compileMutation((source) => {
      const coordinator = swiftDeclaration(source, 'private final class ReportedSize');
      const delivery = swiftDeclaration(coordinator, 'private func deliver(');
      const splitDelivery = delivery.replace(
        'deliveryScheduled = false',
        'deliveryScheduled = false\n    stateLock.unlock()\n    stateLock.lock()',
      );
      if (splitDelivery === delivery) {
        throw new Error('Missing native delivery dequeue seam for the old-race control');
      }
      return source.replace(delivery, splitDelivery);
    });
    await expect(runSwiftUiSizeScenario(mutated, 'drain-report-race')).rejects.toThrow('lost latest A while B drained');
  }, 150_000);
});
