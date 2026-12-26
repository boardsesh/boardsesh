import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const requireOptionalNativeModule = vi.fn();
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule }));

const moduleFile = (path: string) =>
  readFileSync(new URL(`../../../modules/attempt-storage/${path}`, import.meta.url), 'utf8');

const count = (parameters: string) => [...parameters.matchAll(/(?:^|,)\s*\w+:/g)].length;

describe('the list of linked videos in iCloud', () => {
  beforeEach(() => {
    vi.resetModules();
    requireOptionalNativeModule.mockReset();
  });

  it('is null in an app without the native part, also when personal storage is there', async () => {
    const storage = { directory: vi.fn() };
    requireOptionalNativeModule.mockImplementation((name: string) =>
      name === 'BoardseshAttemptStorage' ? storage : null,
    );
    const { attemptLinksCloud, attemptStorage } = await import('../../../modules/attempt-storage/src');
    expect(attemptLinksCloud).toBeNull();
    expect(attemptStorage).toBe(storage);
  });

  it('is its own native module where there is one', async () => {
    const links = { list: vi.fn() };
    requireOptionalNativeModule.mockImplementation((name: string) => (name === 'BoardseshAttemptLinks' ? links : null));
    const { attemptLinksCloud } = await import('../../../modules/attempt-storage/src');
    expect(attemptLinksCloud).toBe(links);
  });

  it('is null in a browser', async () => {
    const web = await import('../../../modules/attempt-storage/src/index.web');
    expect(web.attemptLinksCloud).toBeNull();
  });

  it('is registered on iPhone only', () => {
    const config = JSON.parse(moduleFile('expo-module.config.json'));
    expect(config.ios.modules).toEqual(['AttemptStorageModule', 'AttemptLinksModule']);
    expect(config.android.modules).toEqual(['com.boardsesh.attemptstorage.AttemptStorageModule']);
  });

  it('describes exactly the functions the Swift module has', () => {
    const swift = moduleFile('ios/AttemptLinksModule.swift');
    const native = [...swift.matchAll(/AsyncFunction\("(\w+)"\) \{ \(([^)]*), promise: Promise\)/g)].map(
      ([, name, parameters]) => [name, count(parameters)],
    );
    const contract = moduleFile('src/index.ts').split('export interface AttemptLinksCloud {')[1].split('\n}')[0];
    const described = [...contract.matchAll(/^ {2}(\w+)\(([^)]*)\)/gm)].map(([, name, parameters]) => [
      name,
      count(parameters),
    ]);
    expect(described.length).toBeGreaterThan(0);
    expect(described).toEqual(native);
    expect(swift).toContain('Name("BoardseshAttemptLinks")');
  });
});
