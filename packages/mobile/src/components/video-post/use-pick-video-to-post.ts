import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { useIsFocused, useNavigation } from 'expo-router';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { setSeeThrough } from '../../lib/see-through-screen';
import { pickerIsFree } from '../video-compare/pick-videos';
import { onceBehindThePicker, pickerIsGone, SAY_IT_WAITS_MS, screenIsUp, type ScreenEvents } from './behind-the-picker';
import { dropVideoDraft, type VideoDraft } from './open-post-video';
import { pickOneVideo } from './pick-one-video';
import { usePickFailure } from './use-pick-failure';
import type { VideoPostTarget } from './video-post-target';

type PickToPost = {
  draftId: string;
  target: VideoPostTarget;
  onPicked: (draft: VideoDraft) => void;
  onClose: () => void;
};

/** Hidden, waiting for the video before this one, or waiting for this one. */
export type PickStage = 'hidden' | 'last-one' | 'getting';

/**
 * Opens the phone's picker on top of the Post screen, once the screen is there. Nothing is drawn until the
 * picker covers it, so whoever goes back in the picker is where they were. Leaving, or signing out, while
 * the phone still copies the video ends it here: the copy is deleted when it comes.
 */
export function usePickVideoToPost({ draftId, target, onPicked, onClose }: PickToPost): PickStage {
  // Typed for every navigator there is, and only the native one says when a screen is up.
  const navigation = useNavigation() as unknown as ScreenEvents & { isFocused: () => boolean };
  const askAgain = usePickFailure();
  const [stage, setStage] = useState<PickStage>('hidden');
  const [isOver, setOver] = useState(false);
  const isFocused = useIsFocused();
  const isHere = useRef(true);

  const run = useEffectEvent(async (isStillHere: () => boolean) => {
    const showStage = (next: PickStage) => {
      setStage(next);
      setSeeThrough(draftId, next === 'hidden');
    };
    // Another screen can have opened on top of this one.
    const isWanted = () => isStillHere() && navigation.isFocused();
    // An iPhone closes its picker for any screen that opens, and never says so.
    const onceCovered = (over: () => void) => (Platform.OS === 'ios' ? navigation.addListener('blur', over) : () => {});
    await screenIsUp(navigation);
    let again = true;
    while (again) {
      again = false;
      const saying = setTimeout(() => isStillHere() && showStage('last-one'), SAY_IT_WAITS_MS);
      await pickerIsFree().finally(() => clearTimeout(saying));
      if (!isWanted()) {
        break;
      }
      const stop = onceBehindThePicker(() => showStage('getting'));
      const result = await pickOneVideo(isStillHere, onceCovered).finally(stop);
      if (!isStillHere()) {
        break;
      }
      if (result.kind === 'picked') {
        setSeeThrough(draftId, false);
        const { video, bytes, filmedMs } = result;
        onPicked({ target, video, bytes, filmedMs });
        return;
      }
      if (result.kind === 'failed') {
        // It is about a video, so it is said on the page that the video was for.
        showStage('getting');
        again = (await askAgain(result.why)) && isStillHere();
        if (!again) {
          setOver(true);
          return;
        }
      }
    }
    if (isHere.current) {
      showStage('hidden');
      await pickerIsGone();
      setOver(true);
    }
  });

  const hasStarted = useRef(false);
  useEffect(() => {
    isHere.current = true;
    if (!hasStarted.current) {
      hasStarted.current = true;
      const account = captureAuthCredentialGeneration();
      void run(() => isHere.current && isAuthCredentialGenerationCurrent(account));
    }
    return () => {
      isHere.current = false;
      dropVideoDraft(draftId);
    };
  }, [draftId]);

  // Not while another screen is on top, because then that one would close.
  useEffect(() => {
    if (isOver && isFocused) {
      onClose();
    }
  }, [isOver, isFocused, onClose]);
  return stage;
}
