import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { RULES, checkPatchesApplied, type PatchRule } from '../mobile-patches-check';
import { swiftDeclaration } from '../check-swiftui-size-native';

const repository = resolve(import.meta.dirname, '../..');
const source = readFileSync(resolve(repository, 'packages/mobile/node_modules/@expo/ui/ios/RNHostView.swift'), 'utf8');
const sizingRule = RULES.find((rule) => rule.package === '@expo/ui' && rule.file === 'ios/RNHostView.swift');

function checkSource(candidate: string) {
  if (!sizingRule) {
    throw new Error('No Expo UI native sizing rule registered');
  }
  return checkPatchesApplied([sizingRule], {
    patchedDependencies: { [sizingRule.patchedKey]: 'patches/@expo__ui@58.1.0.patch' },
    readInstalledVersion: () => '58.1.0',
    readInstalledFile: () => candidate,
  }).errors;
}

describe('installed Expo UI sizing safeguards', () => {
  it('preserves the existing iOS safeguards and registers the installed sizing source', () => {
    const iosRules: readonly PatchRule[] = RULES.filter(
      (rule) => rule.package === '@expo/ui' && (rule.file.startsWith('ios/') || rule.file.endsWith('.ios.tsx')),
    );
    expect(iosRules.map((rule) => rule.file)).toEqual([
      'src/community/bottom-sheet/BottomSheet.ios.tsx',
      'ios/ExpoUITouchHandlerHelper.mm',
      'ios/RNHostView.swift',
    ]);
    expect(checkSource(source)).toEqual([]);
  });

  it('rejects an inline publish even when the deferred coordinator remains installed', () => {
    const regressed = source.replace(
      'lastReported.report(size, to: shadowNodeProxy)',
      'shadowNodeProxy.setViewSize?(size)',
    );
    expect(regressed).not.toBe(source);
    expect(checkSource(regressed)).not.toEqual([]);
  });

  it.each([
    'DispatchQueue.main.async { [weak self] in',
    '.onDisappear { lastReported.endReporting() }',
    'lastReported.beginReporting()',
  ])('rejects removal of %s', (fragment) => {
    expect(source).toContain(fragment);
    expect(checkSource(source.replace(fragment, '/* removed safeguard */'))).not.toEqual([]);
  });

  it('owns reporting state in the conditional background mount', () => {
    const host = swiftDeclaration(source, 'struct RNHostView:');
    const background = swiftDeclaration(source, 'private struct ReportAnimatedHostSize:');
    expect(host).not.toContain('@State private var lastReportedSize');
    expect(host).toContain('.background(ReportAnimatedHostSize(shadowNodeProxy: props.shadowNodeProxy))');
    expect(background).toContain('@State private var lastReportedSize = ReportedSize()');
    expect(background).toContain('lastReported: lastReportedSize');
  });

  it('records a dequeued size under the same lock before publishing outside it', () => {
    const delivery = swiftDeclaration(source, 'private func deliver(_ expectedGeneration: UInt64)');
    const dequeued = delivery.indexOf('deliveryScheduled = false');
    const recorded = delivery.indexOf('deliveredSize = size');
    expect(dequeued).toBeGreaterThan(0);
    expect(recorded).toBeGreaterThan(dequeued);
    expect(delivery.slice(dequeued, recorded)).not.toContain('stateLock.lock()');
    expect(delivery).toContain('stateLock.unlock()\n    publish(size)');
  });
});

describe('native sizing probe CI wiring', () => {
  const workflow = parseYaml(readFileSync(resolve(repository, '.github/workflows/ios-rn-ci.yml'), 'utf8')) as {
    on: { pull_request: { paths: string[] } };
    jobs: Record<string, { steps: { name?: string; run?: string }[] }>;
  };
  const gate = readFileSync(resolve(repository, '.github/actions/mobile-native-gate/action.yml'), 'utf8');
  const probePaths = [
    'scripts/check-swiftui-size-native.ts',
    'scripts/__tests__/swiftui-size-native.test.ts',
    'scripts/__tests__/fixtures/swiftui-size-reentrancy.swift',
  ];

  it('executes the probe in the native macOS build job', () => {
    expect(workflow.jobs['build-and-test'].steps).toContainEqual({
      name: 'Check SwiftUI size reporting',
      run: 'vp test run --project scripts scripts/__tests__/swiftui-size-native.test.ts scripts/__tests__/expo-ui-sizing-patch.test.ts --reporter=agent',
    });
  });

  it('runs the live patch guard when extracted iOS rules change', () => {
    const mainCi = readFileSync(resolve(repository, '.github/workflows/ci.yml'), 'utf8');
    const mobilePaths = mainCi.slice(
      mainCi.indexOf('            mobile:\n'),
      mainCi.indexOf('            mobileDeps:\n'),
    );
    expect(mobilePaths).toContain("'scripts/lib/expo-ui-ios-patch-rules.ts'");
  });

  it.each(probePaths)('runs native CI when %s changes', (changedPath) => {
    expect(workflow.on.pull_request.paths).toContain(changedPath);
    const swiftGate = gate.slice(gate.indexOf('# The Swift unit tests'), gate.indexOf('# Path screen:'));
    expect(swiftGate).toContain('if [ "$PLATFORM" = ios ]');
    expect(swiftGate).toContain(changedPath);
  });
});
