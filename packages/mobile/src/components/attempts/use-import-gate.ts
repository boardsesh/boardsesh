import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { videoIntake } from '../../../modules/video-intake/src';
import { videoLibrary, type LibraryAccess } from '../../../modules/video-intake/src/library';
import { getPreference, setPreference } from '../../lib/preference-store';
import { useFeatureFlag } from '../../providers/feature-flags-provider';
import type { ImportWay } from './import-way';

const introKey = 'boardsesh_video_links_intro';

/**
 * - `intro`: before the first import, what happens to their videos. The phone's own question comes after it.
 * - `limited`: the phone only shows us the videos they chose, so new ones need choosing there too.
 */
type Step = { screen: 'intro' | 'limited'; access: LibraryAccess };

function wayFor(access: LibraryAccess): ImportWay | 'limited' {
  if (access === 'limited') {
    return 'limited';
  }
  return access === 'all' ? { kind: 'link' } : { kind: 'copy', reason: 'access' };
}

/** Between the tap on Import videos and the picker. On Android there is nothing to ask, so nothing shows. */
export function useImportGate() {
  const isOn = useFeatureFlag('video-links') === true && videoLibrary !== null && videoIntake !== null;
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
    const way = wayFor(access);
    const hasSeen = await getPreference<boolean>(introKey).catch(() => null);
    const isKnown = hasSeen === true && access !== 'unasked';
    if (isKnown && way !== 'limited') {
      return way;
    }
    waiting.current?.(null);
    return new Promise((resolve) => {
      waiting.current = resolve;
      setStep({ screen: isKnown ? 'limited' : 'intro', access });
    });
  }, [isOn]);

  /** They read the intro. */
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
    const way = wayFor(access);
    if (chosen.length) {
      return answer({ kind: 'chosen', videos: chosen });
    }
    if (way !== 'limited') {
      return answer(way);
    }
    if (waiting.current) {
      setStep({ screen: 'limited', access });
    }
  }, [answer]);

  return {
    step,
    pass,
    start,
    /** Videos they just gave us access to come in without picking them once more. False when there are none. */
    chooseNew: useCallback(async () => {
      const chosen = videoLibrary ? (await videoLibrary.extend()).chosen : [];
      if (chosen.length) {
        answer({ kind: 'chosen', videos: chosen });
      }
      return chosen.length > 0;
    }, [answer]),
    pick: useCallback(() => answer({ kind: 'link' }), [answer]),
    leave: useCallback(() => answer(null), [answer]),
  };
}
export type ImportGateState = ReturnType<typeof useImportGate>;
