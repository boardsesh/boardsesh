import { vi } from 'vitest';
import { aPhone, settle } from './pipeline-phone';
import { shareWork, type KeeperState, type NativeWork } from '../../../background-work/share-work';
import { isImportBusy, subscribeImport } from '../../import-job-state';
import { keepImporting } from '../keep-importing';
import type { PipelinePorts } from '../ports';

/** Android's side by hand. `service` is the foreground service, and nothing else keeps the app running. */
function fakeAndroid() {
  let service: KeeperState = 'none';
  let expire: Parameters<NativeWork['onExpired']>[0] = () => {};
  let answers: (() => void)[] = [];
  const phone = { says: 'yes' as 'yes' | 'no' | 'later', isAvailable: true };
  const native = {
    isAvailable: vi.fn(() => phone.isAvailable),
    begin: vi.fn<NativeWork['begin']>(
      () =>
        new Promise((resolve) => {
          const answer = () => {
            service = phone.says === 'yes' ? 'running' : 'none';
            resolve(phone.says === 'yes');
          };
          if (phone.says === 'later') {
            answers.push(answer);
          } else {
            answer();
          }
        }),
    ),
    update: vi.fn<NativeWork['update']>(),
    end: vi.fn<NativeWork['end']>(() => {
      service = 'none';
    }),
    keeperOf: (mode) => (mode === 'local' ? service : 'none'),
    onKeeperChange: () => () => {},
    retry: () => {},
    onExpiring: () => () => {},
    onExpired: (listener) => {
      expire = listener;
      return () => {};
    },
    onAction: () => () => {},
  } satisfies NativeWork;
  return {
    native,
    phone,
    isServiceRunning: () => service === 'running',
    answer: async (says: 'yes' | 'no') => {
      phone.says = says;
      const waiting = answers;
      answers = [];
      waiting.forEach((settleOne) => settleOne());
      await settle();
    },
    /** Six hours are up, or nothing was heard for ten minutes. */
    timeOut: async (reason: 'system' | 'user' = 'system') => {
      service = 'none';
      expire(reason);
      await settle();
    },
  };
}

const stops: (() => void)[] = [];
export const stopLater = (stop: () => void) => void stops.push(stop);
export const stopAndroids = () => stops.splice(0).forEach((stop) => stop());

/** The real pipeline, its copies and the real card, over Android's side by hand. */
export async function anAndroid(over: Partial<PipelinePorts> = {}) {
  const world = await aPhone(over);
  const android = fakeAndroid();
  const app = { isFront: true, listeners: new Set<() => void>() };
  const work = shareWork(android.native).source('import');
  const stop = keepImporting({
    work,
    run: { now: world.pipeline.snapshot, subscribe: world.pipeline.subscribe },
    copies: { now: world.pipeline.copies, isBusy: isImportBusy, subscribe: subscribeImport },
    app: {
      isFront: () => app.isFront,
      subscribe: (listener) => {
        app.listeners.add(listener);
        return () => app.listeners.delete(listener);
      },
    },
    words: ({ done, total }) => ({ title: `Importing ${total} videos`, subtitle: `${done} of ${total}` }),
    channel: () => 'In progress',
  });
  stopLater(stop);
  return {
    ...world,
    ...android,
    work,
    stop,
    go: async (to: 'away' | 'back') => {
      app.isFront = to === 'back';
      app.listeners.forEach((listener) => listener());
      await settle();
    },
  };
}
