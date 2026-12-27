import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { videoIntake } from '../../../modules/video-intake/src';
import { videoLibrary, type LibraryAccess } from '../../../modules/video-intake/src/library';
import { getPreference, setPreference } from '../../lib/preference-store';
import type { ImportWay } from './import-way';

const introKey = 'boardsesh_video_links_intro';

/** Before the first import: what happens to their videos. The phone's own question comes after it. */
type Step = { access: LibraryAccess };

/**
 * With access to some videos the picker still shows them all. One we may not open is asked about once it is
 * chosen, so nobody passes a page about it first.
 */
const wayFor = (access: LibraryAccess): ImportWay =>
  access === 'all' || access === 'limited' ? { kind: 'link' } : { kind: 'copy', reason: 'access' };

/** Between the tap on Import videos and the picker. On Android there is nothing to ask, so nothing shows. */
export function useImportGate() {
  const isOn = videoLibrary !== null && videoIntake !== null;
  const [step, setStep] = useState<Step | null>(null);
  const waiting = useRef<((way: ImportWay | null) => void) | null>(null);
  const answer = useCallback((way: ImportWay | null) => {
    waiting.current?.(way);
    waiting.current = null;
    setStep(null);
  }, []);
  // Whoever leaves this screen has not chosen anything.
  useEffect(() => () => waiting.current?.(null), []);

  /** How the videos come in, or null when the climber went back. */
  const pass = useCallback(async (): Promise<ImportWay | null> => {
    if (!isOn || !videoLibrary) {
      return { kind: 'copy' };
    }
    if (Platform.OS !== 'ios') {
      return { kind: 'link' };
    }
    const access = await videoLibrary.access();
    const hasSeen = await getPreference<boolean>(introKey).catch(() => null);
    // Also once more when the phone is going to ask again, after a reinstall or a reset.
    if (hasSeen === true && access !== 'unasked') {
      return wayFor(access);
    }
    waiting.current?.(null);
    return new Promise((resolve) => {
      waiting.current = resolve;
      setStep({ access });
    });
  }, [isOn]);

  /** They read the intro. Closing it instead leaves it for the next time. */
  const start = useCallback(async () => {
    if (!videoLibrary) {
      return;
    }
    let access = await videoLibrary.access();
    let chosen: Awaited<ReturnType<typeof videoLibrary.ask>>['chosen'] = [];
    if (access === 'unasked') {
      ({ access, chosen } = await videoLibrary.ask({ readChosen: true }));
    }
    await setPreference(introKey, true).catch(() => {});
    answer(chosen.length ? { kind: 'chosen', videos: chosen } : wayFor(access));
  }, [answer]);

  return {
    step,
    pass,
    start,
    leave: useCallback(() => answer(null), [answer]),
  };
}
export type ImportGateState = ReturnType<typeof useImportGate>;
