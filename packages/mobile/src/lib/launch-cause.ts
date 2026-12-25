// What started the app, for whoever treats one start differently from another.
import { AppState, Platform } from 'react-native';
import { getLinkingURL } from 'expo-linking';
import { ShareIntentModule } from 'expo-share-intent';

/**
 * Only iOS starts this React root without UI (a LiveActivityIntent launch), and
 * it reports that as `background`. Android reports `background` until its
 * activity resumes even on an ordinary launch, so it never counts there.
 *
 * iOS reads `UIApplication.applicationState` when the AppState module is first
 * touched, and an ordinary foreground launch can in principle still be in
 * `background` or `inactive` that early. `inactive` is treated as foreground.
 * A `background` read skips the gate, and leaves a breadcrumb so a foreground
 * launch misread this way is visible rather than silent.
 */
export function wasLaunchedInBackground(): boolean {
  return Platform.OS === 'ios' && AppState.currentState === 'background';
}

/**
 * Another app's share started this one, a video or a link, or came in since.
 *
 * ShareTargetProvider asks expo-share-intent for that share as soon as auth is ready, and native keeps nothing
 * after that. From then on this runtime is the only one that has it. Android only says so until then. An iPhone
 * goes by the address the share extension opened the app with, which is still there after JS has asked.
 */
export function wasStartedByShare(): boolean {
  if (Platform.OS === 'ios') {
    // hasShareIntent always answers false here. useShareIntent knows a share by the same words.
    return getLinkingURL()?.includes('://dataUrl=') === true;
  }
  return Platform.OS === 'android' && ShareIntentModule?.hasShareIntent('') === true;
}
