// modules/background-work/src/index.ts reaches expo-modules-core at import, which has no native globals under
// Vitest's node env. This stub is the module as a browser, iOS below 26, Android below 14 and every binary built
// before it see it: it never keeps the app running. Suites that drive it register their own vi.mock of the same specifier;
// background-work-module.test.ts imports the real file by its directory path (`…/src`, which the alias does not
// match) to test it.
import type { Transfer, WorkRequest, WorkWords } from '../modules/background-work/src';

export type { Transfer, WorkRequest, WorkWords } from '../modules/background-work/src';

const never = () => () => {};

export const isAvailable = (): boolean => false;
export const canUseGpu = (): boolean => false;
export const keepsCutGoing = (): boolean => false;
export const isRunning = (): boolean => false;
export const begin = async (_request: WorkRequest): Promise<boolean> => false;
export const update = (_card: { fraction: number; transfer?: Transfer } & Partial<WorkWords>): void => {};
export const end = (_succeeded: boolean): void => {};
export const onExpired = (_listener: () => void): (() => void) => never();
export const onRunningChange = (_listener: () => void): (() => void) => never();
