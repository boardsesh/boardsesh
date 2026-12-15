import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { nativeGateDecision } from './helpers/native-gate';
import {
  checkLibcxxSymbols,
  findIncompatibleLibcxxImports,
  main,
  listLibcxxBinaries,
  type LibcxxInspector,
} from '../check-ios-libcxx-symbols';

const exceptionPointer = '__ZNSt13exception_ptr31__from_native_exception_pointerEPv';
const initializeException = '___cxa_init_primary_exception';
const ordinaryImport = '                 (undefined) external _NSLog (from Foundation)\n';

function inspector(overrides: Partial<LibcxxInspector> = {}): LibcxxInspector {
  return {
    readMinimumVersion: () => '16.4',
    listBinaries: () => new Map([['Boardsesh', '/app/Boardsesh']]),
    readSymbols: () => ordinaryImport,
    ...overrides,
  };
}

describe('iOS libc++ compatibility', () => {
  it.each([
    'scripts/check-ios-libcxx-symbols.ts',
    'scripts/__tests__/check-ios-libcxx-symbols.test.ts',
    'scripts/mobile-framework-abi-check.ts',
    'scripts/__tests__/mobile-framework-abi-check.test.ts',
    'scripts/__tests__/helpers/native-gate.ts',
  ])('forces the iOS check when only %s changes', (changedPath) => {
    expect(nativeGateDecision(changedPath)).toBe('should_build=true');
    expect(nativeGateDecision(changedPath, 'android')).toBe('should_build=false');
  });

  it('preserves the native-build skip for ordinary mobile JavaScript changes', () => {
    expect(nativeGateDecision('packages/mobile/src/example.ts')).toBe('should_build=false');
  });

  it('rejects both strong undefined iOS 18 exception imports', () => {
    const output = [
      `                 (undefined) external ${exceptionPointer} (from libc++)`,
      `                 (undefined) external ${initializeException} (from libc++)`,
    ].join('\n');
    expect(findIncompatibleLibcxxImports('Boardsesh', output)).toEqual([
      { binary: 'Boardsesh', symbol: exceptionPointer },
      { binary: 'Boardsesh', symbol: initializeException },
    ]);
  });

  it('allows weak references, definitions and unrelated libc++ imports', () => {
    const output = [
      `                 (undefined) weak external ${exceptionPointer} (from libc++)`,
      `0000000000001234 (__TEXT,__text) external ${initializeException}`,
      '                 (undefined) external __ZSt17current_exceptionv (from libc++)',
    ].join('\n');
    expect(findIncompatibleLibcxxImports('Boardsesh', output)).toEqual([]);
  });

  it('checks the Debug dylib and every unique embedded binary', () => {
    const readSymbols = vi.fn((binary: string) =>
      binary.endsWith('.debug.dylib')
        ? `                 (undefined) external ${exceptionPointer} (from libc++)`
        : ordinaryImport,
    );
    const result = checkLibcxxSymbols(
      '/app',
      inspector({
        listBinaries: () =>
          new Map([
            ['Boardsesh', '/app/Boardsesh'],
            ['Boardsesh.debug.dylib', '/app/Boardsesh.debug.dylib'],
            ['hermes', '/app/Frameworks/hermes.framework/hermes'],
            ['libswift', '/app/Frameworks/libswift.dylib'],
            ['libswift.dylib', '/app/Frameworks/libswift.dylib'],
          ]),
        readSymbols,
      }),
    );
    expect(result.inspectedBinaries).toBe(4);
    expect(readSymbols).toHaveBeenCalledTimes(4);
    expect(result.findings).toEqual([{ binary: '/app/Boardsesh.debug.dylib', symbol: exceptionPointer }]);
  });

  it('allows iOS 18-only symbols when the app requires iOS 18', () => {
    const readSymbols = vi.fn();
    expect(checkLibcxxSymbols('/app', inspector({ readMinimumVersion: () => '18.0', readSymbols }))).toEqual({
      minimumVersion: '18.0',
      inspectedBinaries: 0,
      findings: [],
    });
    expect(readSymbols).not.toHaveBeenCalled();
  });

  it.each(['', '16.x', 'unavailable', '17.0\n18.0'])('fails closed on invalid minimum version %j', (minimumVersion) => {
    expect(() => checkLibcxxSymbols('/app', inspector({ readMinimumVersion: () => minimumVersion }))).toThrow(
      'MinimumOSVersion',
    );
  });

  it('fails closed when no native binaries are found', () => {
    expect(() => checkLibcxxSymbols('/app', inspector({ listBinaries: () => new Map() }))).toThrow(
      'No native binaries',
    );
  });

  it('fails closed when the symbol listing proves nothing', () => {
    expect(() => checkLibcxxSymbols('/app', inspector({ readSymbols: () => 'nm: no symbols' }))).toThrow(
      'Cannot parse undefined symbols',
    );
  });

  it('allows import-free native images after successful nm inspection', () => {
    expect(checkLibcxxSymbols('/app', inspector({ readSymbols: () => '' }))).toEqual({
      minimumVersion: '16.4',
      inspectedBinaries: 1,
      findings: [],
    });
  });

  it('collects root Debug dylibs and embedded frameworks with the declared executable', () => {
    const root = mkdtempSync(join(tmpdir(), 'boardsesh-libcxx-'));
    const app = join(root, 'Renamed.app');
    try {
      mkdirSync(join(app, 'Frameworks', 'hermes.framework'), { recursive: true });
      writeFileSync(join(app, 'Boardsesh'), '');
      writeFileSync(join(app, 'Boardsesh.debug.dylib'), '');
      writeFileSync(join(app, '__preview.dylib'), '');
      writeFileSync(join(app, 'Frameworks', 'hermes.framework', 'hermes'), '');
      expect([...new Set(listLibcxxBinaries(app, () => 'Boardsesh').values())].sort()).toEqual(
        [
          join(app, 'Boardsesh'),
          join(app, 'Boardsesh.debug.dylib'),
          join(app, 'Frameworks', 'hermes.framework', 'hermes'),
          join(app, '__preview.dylib'),
        ].sort(),
      );
      expect(() => listLibcxxBinaries(app, () => 'Missing')).toThrow('App executable is missing');
      expect(() => listLibcxxBinaries(app, () => '../Other')).toThrow('Invalid CFBundleExecutable');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('fails closed when native inspection fails', () => {
    expect(
      main(
        ['--app', '/app'],
        inspector({
          readSymbols: () => {
            throw new Error('nm failed');
          },
        }),
      ),
    ).toBe(1);
  });

  it('reports a failing exit code for an incompatible artifact', () => {
    expect(
      main(
        ['--app', '/app'],
        inspector({
          readSymbols: () => `                 (undefined) external ${initializeException} (from libc++)`,
        }),
      ),
    ).toBe(1);
  });

  it('passes a compatible artifact and requires an explicit built app', () => {
    expect(main(['--app', '/app'], inspector())).toBe(0);
    expect(main([], inspector())).toBe(1);
  });
});
