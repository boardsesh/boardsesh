/// <reference types="node" />

/**
 * Xcode 27's Swift C++ interop can emit iOS 18-only libc++ calls even when the
 * deployment target is older. Dyld then exits before main(), so neither crash
 * reporting nor a launch smoke on a recent simulator can catch this reliably.
 * Inspect the built product before upload, including Debug's root .debug.dylib.
 * See https://github.com/margelo/nitro/pull/1824.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { listAppBinaries, parseNmOutput } from './mobile-framework-abi-check';

const incompatibleSymbols = new Set([
  '__ZNSt13exception_ptr31__from_native_exception_pointerEPv',
  '___cxa_init_primary_exception',
]);

export interface LibcxxFinding {
  binary: string;
  symbol: string;
}

export interface LibcxxInspector {
  readMinimumVersion(appPath: string): string;
  readExecutableName(appPath: string): string;
  listBinaries(appPath: string): Map<string, string>;
  readSymbols(binaryPath: string): string;
}

export interface LibcxxCheckResult {
  minimumVersion: string;
  inspectedBinaries: number;
  findings: LibcxxFinding[];
}

function plistString(appPath: string, key: string): string {
  return execFileSync('plutil', ['-extract', key, 'raw', '-o', '-', join(appPath, 'Info.plist')], {
    encoding: 'utf8',
    timeout: 30_000,
  }).trim();
}

function appExecutablePath(appPath: string, executableName: string): string {
  if (!executableName || basename(executableName) !== executableName) {
    throw new Error(`Invalid CFBundleExecutable in ${appPath}/Info.plist.`);
  }
  return join(appPath, executableName);
}

/** Reuse the embedded-framework walk, adding Swift's root Debug dylib. */
export function listLibcxxBinaries(
  appPath: string,
  readExecutableName = (path: string) => plistString(path, 'CFBundleExecutable'),
): Map<string, string> {
  const executableName = readExecutableName(appPath);
  const executable = appExecutablePath(appPath, executableName);
  if (!existsSync(executable) || !statSync(executable).isFile()) {
    throw new Error(`App executable is missing: ${executable}.`);
  }
  const binaries = listAppBinaries(appPath);
  binaries.set(executableName, executable);
  for (const entry of readdirSync(appPath)) {
    const path = join(appPath, entry);
    if (entry.endsWith('.dylib') && statSync(path).isFile()) {
      binaries.set(entry, path);
    }
  }
  return binaries;
}

export const libcxxInspector: LibcxxInspector = {
  readMinimumVersion: (appPath) => plistString(appPath, 'MinimumOSVersion'),
  readExecutableName: (appPath) => plistString(appPath, 'CFBundleExecutable'),
  listBinaries: listLibcxxBinaries,
  readSymbols: (binaryPath) =>
    execFileSync('nm', ['-arch', 'arm64', '-m', '-u', binaryPath], {
      encoding: 'utf8',
      timeout: 60_000,
      maxBuffer: 32 * 1024 * 1024,
    }),
};

/** Only strong, undefined references require the symbol at process load. */
export function findIncompatibleLibcxxImports(binary: string, output: string): LibcxxFinding[] {
  return parseNmOutput(output)
    .imports.filter((symbol) => !symbol.weak && incompatibleSymbols.has(symbol.name))
    .map((symbol) => ({ binary, symbol: symbol.name }));
}

export function checkLibcxxSymbols(appPath: string, inspector: LibcxxInspector = libcxxInspector): LibcxxCheckResult {
  const minimumVersion = inspector.readMinimumVersion(appPath);
  if (!/^\d+(?:\.\d+){0,2}$/.test(minimumVersion)) {
    throw new Error(`Invalid or missing MinimumOSVersion: ${JSON.stringify(minimumVersion)}.`);
  }
  const result: LibcxxCheckResult = { minimumVersion, inspectedBinaries: 0, findings: [] };
  if (Number(minimumVersion.split('.')[0]) >= 18) {
    return result;
  }

  const executable = appExecutablePath(appPath, inspector.readExecutableName(appPath));
  const binaries = [...new Set(inspector.listBinaries(appPath).values())];
  if (binaries.length === 0) {
    throw new Error(`No native binaries found in ${appPath}.`);
  }
  if (!binaries.includes(executable)) {
    throw new Error(`Declared app executable was not inspected: ${executable}.`);
  }
  for (const binary of binaries) {
    const output = inspector.readSymbols(binary);
    const importedSymbols = parseNmOutput(output).imports;
    if (binary === executable && importedSymbols.length === 0) {
      throw new Error(`No undefined symbols were inspected in the declared app executable: ${executable}.`);
    }
    // nm exits successfully with empty stdout for import-free images such as
    // Xcode's __preview.dylib. A nonempty, unparseable listing is not evidence.
    if (output.trim() !== '' && importedSymbols.length === 0) {
      throw new Error(`Cannot parse undefined symbols in ${binary}.`);
    }
    result.inspectedBinaries += 1;
    result.findings.push(...findIncompatibleLibcxxImports(binary, output));
  }
  return result;
}

export function main(argv = process.argv.slice(2), inspector: LibcxxInspector = libcxxInspector): number {
  const appPath = argv.length === 2 && argv[0] === '--app' ? argv[1] : null;
  if (!appPath) {
    console.error('[ios-libcxx] Pass the built app: --app <path-to-.app>');
    return 1;
  }
  try {
    const result = checkLibcxxSymbols(appPath, inspector);
    if (result.findings.length > 0) {
      console.error(
        `[ios-libcxx] FAILED: this app supports iOS ${result.minimumVersion}, but needs iOS 18-only symbols:`,
      );
      for (const finding of result.findings) {
        console.error(`  ${finding.binary}: ${finding.symbol}`);
      }
      console.error('Rebuild with the Nitro exception compatibility fix before distributing this native app.');
      return 1;
    }
    console.log(
      `[ios-libcxx] OK: minimum iOS ${result.minimumVersion}; ${result.inspectedBinaries} native binaries inspected.`,
    );
    return 0;
  } catch (error) {
    console.error(`[ios-libcxx] FAILED: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}
