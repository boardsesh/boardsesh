import { AccessibilityInfo } from 'react-native';

/**
 * Announce to a screen reader without cutting off whatever VoiceOver is reading:
 * two toasts in a row, or a toast over an Undo snackbar, are both heard. `queue` is
 * iOS's own option. Android speaks the message too, without it. The plain call is
 * the fallback where the options form is absent.
 * Words in an `accessibilityLiveRegion` are read by Android already, so call this
 * for those on iOS only, or Android says them twice.
 */
export function announceQueued(message: string): void {
  if (typeof AccessibilityInfo.announceForAccessibilityWithOptions === 'function') {
    AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true });
  } else {
    AccessibilityInfo.announceForAccessibility(message);
  }
}
