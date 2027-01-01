import { addLowPowerModeListener, isLowPowerModeEnabledAsync } from 'expo-battery';
import { AppState } from 'react-native';
import { isAtWork } from '../../long-tasks/adapters/import-run-phases';
import type { Archive } from '../archive';
import { canFindTries, canSplit } from '../can-split';
import type { CheckContext } from '../check-questions/types';
import { endingScan } from '../ending-scan-engine';
import { importPipeline } from '../import-pipeline/pipeline';
import { TurnCheck, type TurnPorts } from '../import-pipeline/turn-check';
import { readTurns } from '../read-ending';
import type { ReviewClip } from '../review';

type Found = NonNullable<CheckContext['turns']>;
type Listen = (listener: () => void) => () => void;
export type LeftoverPorts = {
  phone: TurnPorts;
  isInFront: () => boolean;
  subscribeAppState: Listen;
  isLowPower: () => Promise<boolean>;
  subscribeLowPower: Listen;
  /** Another check reads videos, or the climber stopped or paused one. Then this one waits for it. */
  isBusy: () => boolean;
  /**
   * The last import, when the climber stopped it or its check of how videos end, also before a restart. Nothing is read
   * after a Stop until they ask for it. Undefined while that is not known yet, and then nothing is read either.
   */
  stoppedRun: () => string | null | undefined;
  /** Tells of both. */
  subscribeBusy: Listen;
};
const NONE: Found = new Map();

/**
 * Looks for several tries in the long videos that no import is at work on: they waited since an earlier one, or it was
 * stopped and the climber asked for a check after that. It is the look of an import (`turn-check.ts`), one video at a
 * time, and only reads while the questions are on screen. What was found is kept until the app closes.
 */
export function createLeftoverTurns(ports: LeftoverPorts) {
  const listeners = new Set<() => void>();
  const tell = () => listeners.forEach((listener) => listener());
  let current: { archive: Archive; check: TurnCheck } | null = null;
  /** The screens that ask about these videos. */
  let shown = 0;
  /** They asked for a check after a Stop. It is over with the look that it was for. */
  let lift: { run: string; leave: () => void } | null = null;
  const endLift = () => {
    lift?.leave();
    lift = null;
  };
  const isStopped = () => {
    const run = ports.stoppedRun();
    return run === undefined || (run !== null && run !== lift?.run);
  };
  const canStart = () => shown > 0 && ports.isInFront() && !ports.isBusy() && !isStopped();
  const onRoom: Listen = (goOn) => {
    const leaves = [ports.subscribeAppState(goOn), ports.subscribeBusy(goOn)];
    listeners.add(goOn);
    return () => {
      leaves.forEach((leave) => leave());
      listeners.delete(goOn);
    };
  };
  const checkOf = (archive: Archive) => {
    if (current?.archive !== archive) {
      current?.check.close();
      const subscribeAway: Listen = (interrupt) =>
        ports.subscribeAppState(() => {
          if (!ports.isInFront()) {
            interrupt();
          }
        });
      const app = { isInFront: canStart, subscribeFront: onRoom, subscribeAway, isLowPower: ports.isLowPower };
      current = { archive, check: new TurnCheck(archive, ports.phone, app, tell) };
    }
    return current.check;
  };
  const goOn = () => {
    if (shown > 0 && current?.check.hasLeft()) {
      const mine = lift;
      void current.check.follow().then(() => {
        if (mine && lift === mine) {
          endLift();
        }
      });
    }
  };
  return {
    found: (archive: Archive): Found => (current?.archive === archive ? current.check.found : NONE),
    bring: (archive: Archive, clips: readonly ReviewClip[]) => {
      const check = checkOf(archive);
      const before = check.found;
      check.bring(clips);
      // An edit invalidates old suggestions even when a new read must wait.
      if (check.found !== before) {
        tell();
      }
      goOn();
    },
    /** The questions are on screen until the returned function is called. */
    show: () => {
      shown += 1;
      goOn();
      tell();
      // It lets go in Low Power Mode, so somebody has to say when that is over.
      const leave = ports.subscribeLowPower(goOn);
      return () => {
        shown -= 1;
        leave();
        if (shown === 0) {
          current?.check.interrupt();
          endLift();
        }
      };
    },
    /** They asked for a check, so a Stop of the import doesn't hold up the look that comes now. The one after it, it does. */
    ask: () => {
      endLift();
      const run = ports.stoppedRun();
      if (run) {
        // Once the import goes on, a new Stop counts.
        const leave = ports.subscribeBusy(() => {
          if (ports.stoppedRun() !== run) {
            endLift();
          }
        });
        lift = { run, leave };
      }
      goOn();
      tell();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

function isOtherCheckBusy() {
  const { isRunning, run } = endingScan.state();
  const atWork = importPipeline.snapshot();
  return isRunning || run?.status === 'stopped' || run?.isPaused === true || (atWork !== null && isAtWork(atWork));
}

/** An older native build might have no scanner. */
export const leftoverTurns = canFindTries()
  ? createLeftoverTurns({
      phone: { canRead: canSplit, read: readTurns },
      isInFront: () => AppState.currentState === 'active',
      subscribeAppState: (listener) => {
        const subscription = AppState.addEventListener('change', listener);
        return () => subscription.remove();
      },
      isLowPower: isLowPowerModeEnabledAsync,
      subscribeLowPower: (listener) => {
        const subscription = addLowPowerModeListener(listener);
        return () => subscription.remove();
      },
      isBusy: isOtherCheckBusy,
      stoppedRun: () => importPipeline.stoppedRun(),
      subscribeBusy: (listener) => {
        const leaves = [endingScan.subscribe(listener), importPipeline.subscribe(listener)];
        return () => leaves.forEach((leave) => leave());
      },
    })
  : null;
