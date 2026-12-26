import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { announceQueued } from '../../lib/announce-queued';
import type { Archive } from '../../lib/attempts/use-archive';

export type Run = (work: () => Promise<void>, message: string | ((failure: unknown) => string)) => Promise<void>;

/** What a screen does with the library, one thing at a time, and what came of it. */
export function useOneAtATime(archive: Archive) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const working = useRef(false);
  const copying = useRef<AbortController | null>(null);

  const run: Run = useCallback(
    async (work, message) => {
      if (!archive.current() || working.current) {
        return;
      }
      working.current = true;
      setBusy(true);
      setProblem(undefined);
      setNotice(undefined);
      try {
        await work();
      } catch (failure) {
        setProblem(typeof message === 'string' ? message : message(failure));
      } finally {
        working.current = false;
        setBusy(false);
      }
    },
    [archive],
  );

  // Android reads the text where it stands.
  useEffect(() => {
    if (notice && Platform.OS === 'ios') {
      announceQueued(notice);
    }
  }, [notice]);

  /** For work that nobody waits for once the screen is gone. Ask for it before the first wait. */
  const begin = useCallback(() => {
    const controller = new AbortController();
    copying.current = controller;
    return controller;
  }, []);
  useEffect(() => () => copying.current?.abort(), [archive]);

  return { run, begin, working, busy, problem, setProblem, notice, setNotice };
}
