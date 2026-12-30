// An iPhone for the tests of an import's check: `pipeline-phone.ts` with the real `ending-scan-engine.ts` over a Vision
// that answers when the test says so. A test file mocks `react-native` with `app-state.ts`.

import { vi } from 'vitest';
import type { EndingReading } from '../../../../../modules/attempt-storage/src';
import { phoneStorage } from '../../__tests__/linked-archive';
import { createEndingScan } from '../../ending-scan-engine';
import { stopImport } from '../../import-job';
import type { CheckPorts } from '../send-check';
import type { TurnPorts } from '../turn-check';
import { appState } from './app-state';
import { aPhone, copies, filmed, minute, picks, settle } from './pipeline-phone';

/** The videos that were opened for reading, each with a way to answer it. */
export const reads: { id: string; answer: (reading: EndingReading) => Promise<void> }[] = [];
export const heat = { isHot: false };
/** What looks for several tries in one video. Nothing does unless a test says so. */
export const tries: { phone?: TurnPorts } = {};
export const openCheckPhone = () => {
  vi.useFakeTimers({ now: filmed + 60 * minute });
  reads.length = 0;
  heat.isHot = false;
  tries.phone = undefined;
  appState.currentState = 'active';
  phoneStorage.now = {
    reserveEnding: () => 'token',
    cancelEnding: vi.fn(),
    endingNeedsCooling: () => heat.isHot,
    reviewEnding: (_token: string, _key: string, id: string) =>
      new Promise((resolve) =>
        reads.push({
          id,
          answer: async (reading) => {
            resolve(reading);
            await settle();
          },
        }),
      ),
  };
};
const scans: ReturnType<typeof createEndingScan>[] = [];
export const closeCheckPhone = () => {
  scans.splice(0).forEach((scan) => scan.forget());
  stopImport();
  vi.useRealTimers();
};

/** An iPhone, whose check and power mode the tests drive. */
export async function anIPhone() {
  const power = { isLow: false, listeners: new Set<() => void>(), away: new Set<() => void>() };
  const listenTo = (those: Set<() => void>) => (listener: () => void) => {
    those.add(listener);
    return () => {
      those.delete(listener);
    };
  };
  const aCheck = (): CheckPorts => {
    const scan = createEndingScan();
    scans.push(scan);
    return {
      scan,
      turns: tries.phone,
      isLowPower: async () => power.isLow,
      subscribeLowPower: listenTo(power.listeners),
      subscribeAway: listenTo(power.away),
    };
  };
  const world = await aPhone({ check: aCheck() });
  const clipIds = () => world.run()?.videos.map(({ clipId }) => clipId ?? '') ?? [];
  return Object.assign(world, {
    scan: () => scans[scans.length - 1],
    clipIds,
    check: () => world.run()?.check,
    /** What is said about each video, in the order they were filmed. */
    checks: () => clipIds().map((id) => world.run()?.check?.videos.get(id)),
    go: async (state: 'active' | 'background') => {
      world.app.isInFront = state === 'active';
      appState.currentState = state;
      appState.listeners.forEach((listener) => listener(state));
      if (state === 'background') {
        power.away.forEach((listener) => listener());
        await settle();
      } else {
        await world.tell('front');
      }
    },
    setLowPower: async (isLow: boolean) => {
      power.isLow = isLow;
      power.listeners.forEach((listener) => listener());
      await settle();
    },
    /** The app starts again. */
    relaunch: () => {
      scans.splice(0).forEach((scan) => scan.forget());
      reads.length = 0;
      world.restart({ check: aCheck() });
    },
    /** Picks this many, and all of them land. */
    bringIn: async (count: number, from = filmed) => {
      const { intake, land } = copies(count);
      await world.pipeline.start(picks(intake));
      for (let index = 0; index < count; index += 1) {
        await land(index, { filmedMs: from + index * 1000 });
      }
    },
  });
}
