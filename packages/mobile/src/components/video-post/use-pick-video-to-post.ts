import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useIsFocused, useNavigation } from 'expo-router';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { pickerIsBusy } from '../video-compare/pick-videos';
import { onceBehindThePicker, pickerIsGone, screenIsUp } from './behind-the-picker';
import { dropVideoDraft, type VideoDraft } from './open-post-video';
import { pickOneVideo } from './pick-one-video';
import { usePickFailure } from './use-pick-failure';
import type { VideoPostTarget } from './video-post-target';

type PickToPost = {
  draftId: string;
  target: VideoPostTarget;
  onPicked: (draft: VideoDraft) => void;
  /** Whether there is anything to see of the screen. */
  onShownChange?: (isShown: boolean) => void;
  onClose: () => void;
};

/** Hidden, waiting for the video before this one, or waiting for this one. */
export type PickStage = 'hidden' | 'last-one' | 'getting';

/**
 * Opens the phone's picker on top of the Post screen, once the screen is there. Nothing is drawn until the
 * picker covers it, so whoever goes back in the picker is where they were. Leaving, or signing out, while
 * the phone still copies the video ends it here: the copy is deleted when it comes.
 */
export function usePickVideoToPost({ draftId, target, onPicked, onShownChange, onClose }: PickToPost): PickStage {
  const navigation = useNavigation();
  const askAgain = usePickFailure();
  const [stage, setStage] = useState<PickStage>('hidden');
  const [isOver, setOver] = useState(false);
  const isFocused = useIsFocused();
  const isHere = useRef(true);

  const run = useEffectEvent(async (isWanted: () => boolean) => {
    const showStage = (next: PickStage) => {
      setStage(next);
      onShownChange?.(next !== 'hidden');
    };
    await screenIsUp(navigation as unknown as Parameters<typeof screenIsUp>[0]);
    let again = true;
    while (again) {
      again = false;
      const lastOne = pickerIsBusy();
      if (lastOne && isWanted()) {
        showStage('last-one');
        await lastOne;
      }
      // A video from another app can have opened its own screen on top of this one.
      if (!isWanted() || !navigation.isFocused()) {
        break;
      }
      const stop = onceBehindThePicker(() => showStage('getting'));
      const result = await pickOneVideo(isWanted).finally(stop);
      if (!isWanted()) {
        break;
      }
      if (result.kind === 'picked') {
        onShownChange?.(true);
        onPicked({ target, video: result.video, bytes: result.bytes });
        return;
      }
      if (result.kind === 'failed') {
        // It is about a video, so it is said on the page that the video was for.
        showStage('getting');
        again = (await askAgain(result.why)) && isWanted();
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
