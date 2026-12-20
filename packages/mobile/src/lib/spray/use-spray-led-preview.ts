import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { MAX_LED_POSITIONS } from '@boardsesh/spray-wall-geometry';
import {
  createLedPreviewSession,
  getLedControllerDriver,
  LedControllerError,
  type LedControllerErrorCode,
  type LedPreviewSession,
} from '@boardsesh/led-controller';
import { getCredentialGeneration, subscribeToCredentialChanges } from '../privacy/privacy-cache';
import { loadSprayLedDriver } from './spray-led-driver';
import { useSprayWallLedSettings, type SprayWallLedSettings } from './use-spray-wall-led-settings';

export type SprayLedPreviewState = 'idle' | 'sending' | 'lit' | 'chasing' | 'stopping';
type PreviewRuntime = { session: LedPreviewSession; active: boolean; generation: number };

/** No controller traffic until the user selects LEDs or starts a lighting test. */
export function useSprayLedPreview(wallUuid: string) {
  return useSprayLedPreviewForSettings(wallUuid, useSprayWallLedSettings(wallUuid));
}

/** Reuse the editor's live settings so a newly confirmed URL is immediately available. */
export function useSprayLedPreviewForSettings(
  wallUuid: string,
  { settings, loading }: { settings: SprayWallLedSettings | null; loading: boolean },
) {
  const enabled = !loading && settings?.enabled === true;
  const url = settings?.controller.url ?? '';
  const controllerType = settings?.controller.type ?? 'wled';
  const brightness = settings?.brightness;
  const autoOffMinutes = settings?.autoOffMinutes;
  const runtime = useRef<PreviewRuntime | null>(null);
  // Brightness and auto-off reach the open session without recreating it: closing
  // it would switch the wall off on every slider step.
  const lighting = useRef({ brightness, autoOffMinutes });
  lighting.current = { brightness, autoOffMinutes };
  const lightingRevision = useRef(0);
  const [state, setState] = useState<SprayLedPreviewState>('idle');
  const [error, setError] = useState<LedControllerErrorCode | null>(null);
  const [available, setAvailable] = useState(false);
  // What the wall shows: all LEDs requested for a full test, or the current LED in a row test.
  const [allLit, setAllLit] = useState(false);
  const allLitNow = useRef(false);
  const allLitIndices = useRef<readonly number[] | undefined>(undefined);
  const [chaseIndex, setChaseIndex] = useState<number | null>(null);

  // A committed Wi-Fi control must already target its current preview session.
  useLayoutEffect(() => {
    setState('idle');
    setError(null);
    setAvailable(false);
    setAllLit(false);
    allLitNow.current = false;
    allLitIndices.current = undefined;
    setChaseIndex(null);
    if (!enabled || !url) {
      return;
    }
    const credentialGeneration = getCredentialGeneration();
    let cancelled = false;
    let dispose: (() => void) | undefined;
    const attach = (session: LedPreviewSession) => {
      if (cancelled || credentialGeneration !== getCredentialGeneration()) {
        void session.detach();
        return;
      }
      const current: PreviewRuntime = { session, active: true, generation: 0 };
      runtime.current = current;
      setAvailable(true);
      const subscription = AppState.addEventListener('change', (next) => {
        if (next === 'active') {
          return;
        }
        const generation = ++current.generation;
        setAllLit(false);
        allLitNow.current = false;
        setChaseIndex(null);
        if (controllerType === 'wled-ble') {
          setState('idle');
          return;
        }
        void session
          .stop()
          .then(() => {
            if (current.active && current.generation === generation) {
              setState('idle');
            }
          })
          .catch((failure: unknown) => {
            if (current.active && current.generation === generation) {
              setState('idle');
              setError(failure instanceof LedControllerError ? failure.code : 'unavailable');
            }
          });
      });
      const credentials = subscribeToCredentialChanges(() => {
        current.active = false;
        current.generation++;
        if (runtime.current === current) {
          runtime.current = null;
        }
        setAvailable(false);
        void session.detach().catch(() => undefined);
      });
      dispose = () => {
        credentials();
        const wasActive = current.active;
        current.active = false;
        current.generation++;
        if (runtime.current === current) {
          runtime.current = null;
        }
        subscription.remove();
        void (wasActive ? session.close() : session.detach()).catch(() => undefined);
      };
    };
    if (controllerType === 'wled-ble') {
      void loadSprayLedDriver(controllerType)
        .then((driver) => {
          if (!cancelled && credentialGeneration === getCredentialGeneration()) {
            attach(createLedPreviewSession(driver, url, lighting.current));
          }
        })
        .catch(() => undefined);
    } else {
      try {
        attach(createLedPreviewSession(getLedControllerDriver(controllerType), url, lighting.current));
      } catch {
        /* Invalid address stays unavailable. */
      }
    }
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, [wallUuid, enabled, url, controllerType]);

  const run = useCallback(
    async (
      nextState: SprayLedPreviewState,
      operation: (current: PreviewRuntime, generation: number) => Promise<boolean>,
      finishedState: SprayLedPreviewState,
    ) => {
      const current = runtime.current;
      if (!current?.active) {
        return false;
      }
      const generation = ++current.generation;
      setError(null);
      setState(nextState);
      setAllLit(false);
      allLitNow.current = false;
      setChaseIndex(null);
      try {
        const completed = await operation(current, generation);
        if (!current.active || current.generation !== generation) {
          return false;
        }
        setState(completed ? finishedState : 'idle');
        // A finished or interrupted row test no longer lights one LED.
        setChaseIndex(null);
        return completed;
      } catch (failure) {
        if (current.active && current.generation === generation) {
          setState('idle');
          setChaseIndex(null);
          setError(failure instanceof LedControllerError ? failure.code : 'unavailable');
        }
        return false;
      }
    },
    [],
  );
  const show = useCallback(
    (indices: readonly number[]) =>
      run('sending', (current) => current.session.show(indices), indices.length ? 'lit' : 'idle'),
    [run],
  );
  /** Validate a complete strip before committing any of its physical indices. */
  const showUnit = useCallback(
    async (firstIndex: number, count: number): Promise<'unit' | 'single' | 'unavailable'> => {
      if (
        !Number.isSafeInteger(firstIndex) ||
        firstIndex < 0 ||
        !Number.isInteger(count) ||
        count < 1 ||
        count > MAX_LED_POSITIONS
      ) {
        return 'unavailable';
      }
      let restoredSingle = false;
      const completed = await run(
        'sending',
        async (current, generation) => {
          try {
            return await current.session.show(Array.from({ length: count }, (_, offset) => firstIndex + offset));
          } catch (failure) {
            if (!(failure instanceof LedControllerError) || failure.code !== 'invalid-indices') {
              throw failure;
            }
            if (!current.active || current.generation !== generation || !current.session.isOwner()) {
              return false;
            }
            restoredSingle = await current.session.show([firstIndex]);
            return restoredSingle;
          }
        },
        'lit',
      );
      if (!completed) {
        return 'unavailable';
      } else {
        if (restoredSingle) {
          return 'single';
        } else {
          return 'unit';
        }
      }
    },
    [run],
  );
  /** Preserve the existing pair API while sharing atomic index validation. */
  const showPair = useCallback(
    async (firstIndex: number): Promise<'pair' | 'single' | 'unavailable'> => {
      const result = await showUnit(firstIndex, 2);
      return result === 'unit' ? 'pair' : result;
    },
    [showUnit],
  );
  /** Without indices, test the entire controller strip. The editor supplies its wired photo LEDs. */
  const lightAll = useCallback(
    (indices?: readonly number[]) => {
      if (indices?.length === 0) {
        return Promise.resolve(false);
      }
      const requestedIndices = indices === undefined ? undefined : [...indices];
      return run(
        'sending',
        async (current, generation) => {
          let appliedRevision: number;
          do {
            appliedRevision = lightingRevision.current;
            const completed = await (requestedIndices
              ? current.session.show(requestedIndices)
              : current.session.lightAll());
            if (!completed || !current.active || current.generation !== generation || !current.session.isOwner()) {
              return false;
            }
            // A slider or timer change can land while the controller is replying.
            // Repeat the same selection with the session's latest options.
          } while (appliedRevision !== lightingRevision.current);
          allLitIndices.current = requestedIndices;
          allLitNow.current = true;
          setAllLit(true);
          return true;
        },
        'lit',
      );
    },
    [run],
  );
  // A new brightness or auto-off goes to the open session; a wall lit with Light all
  // shows it straight away, anything else from its next lighting.
  useEffect(() => {
    const current = runtime.current;
    if (!current?.active) {
      return;
    }
    current.session.setLighting({ brightness, autoOffMinutes });
    lightingRevision.current++;
    if (allLitNow.current && current.session.isOwner()) {
      void lightAll(allLitIndices.current);
    }
  }, [brightness, autoOffMinutes, lightAll]);
  const clear = useCallback(() => run('stopping', (current) => current.session.clear(), 'idle'), [run]);
  const stop = useCallback(() => run('stopping', (current) => current.session.stop(), 'idle'), [run]);
  const chase = useCallback(
    (indices: readonly number[]) => {
      const ordered = [...indices];
      return run(
        'chasing',
        async (current, generation) => {
          for (const [position, index] of ordered.entries()) {
            if (!current.active || current.generation !== generation) {
              return false;
            }
            if (position > 0 && !current.session.isOwner()) {
              return false;
            }
            const started = Date.now();
            if (!(await current.session.show([index]))) {
              return false;
            }
            if (current.active && current.generation === generation) {
              setChaseIndex(index);
            }
            const delay = Math.max(0, 100 - (Date.now() - started));
            if (delay) {
              await new Promise<void>((resolve) => setTimeout(resolve, delay));
            }
          }
          if (!current.active || current.generation !== generation) {
            return false;
          }
          return current.session.stop();
        },
        'idle',
      );
    },
    [run],
  );

  return { available, state, error, allLit, chaseIndex, show, showPair, showUnit, lightAll, clear, stop, chase };
}
