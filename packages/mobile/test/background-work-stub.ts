// modules/background-work/src/index.ts reaches expo-modules-core at import, which has no native globals under
// Vitest's node env. This stub is the module as a browser, iOS below 26, Android below 14 and every binary built
// before it see it: it never keeps the app running. Suites that drive it register their own vi.mock of the same specifier;
// background-work-module.test.ts imports the real file by its directory path (`…/src`, which the alias does not
// match) to test it.
import type {
  ActionKind,
  CardTaps,
  ExpiredReason,
  Transfer,
  WorkRequest,
  WorkWords,
} from '../modules/background-work/src';

export type {
  ActionKind,
  CardTaps,
  ExpiredReason,
  Transfer,
  WorkAction,
  WorkRequest,
  WorkWords,
} from '../modules/background-work/src';

export const DONE_CHANNEL_ID = 'boardsesh_work_done';

const never = () => () => {};

export const isAvailable = (): boolean => false;
export const canUseGpu = (): boolean => false;
export const keepsCutGoing = (): boolean => false;
export const isRunning = (): boolean => false;
export const begin = async (_request: WorkRequest): Promise<boolean> => false;
export const update = (_card: { fraction: number; transfer?: Transfer } & Partial<WorkWords> & CardTaps): void => {};
export const end = (_succeeded: boolean): void => {};
export const ensureDoneChannel = (_name: string): void => {};
export const onExpiring = (_listener: (reason: ExpiredReason) => void | Promise<void>): (() => void) => never();
export const onAction = (_listener: (action: ActionKind) => void): (() => void) => never();
export const onExpired = (_listener: (reason: ExpiredReason) => void): (() => void) => never();
export const onRunningChange = (_listener: () => void): (() => void) => never();
