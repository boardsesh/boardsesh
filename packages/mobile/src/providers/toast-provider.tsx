import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Toast, type ToastAction, type ToastVariant, type ToastData } from '../components/Toast';
import { hapticSuccess, hapticError } from '../lib/haptics';
import { announceQueued } from '../lib/announce-queued';
import { isBrowserPageRetired } from '../lib/browser-page-retirement';

const MAX_VISIBLE_TOASTS = 2;
const DEFAULT_DURATION = 3000;
/** Long enough to read the message and reach the action word. */
const ACTION_DURATION = 5000;

type ToastContextValue = {
  /**
   * `action` adds one tappable word ("Open"). Pass `undefined` for `duration`
   * to get the default, which is longer for a toast with an action.
   */
  showToast: (message: string, variant?: ToastVariant, duration?: number, action?: ToastAction) => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast must be used within ToastProvider');
  }
  return context;
}

let nextId = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastData[]>([]);
  const toastsRef = useRef(toasts);
  toastsRef.current = toasts;

  const showToast = useCallback(
    (message: string, variant: ToastVariant = 'info', duration?: number, action?: ToastAction) => {
      // A browser page whose account left is cleaning up before it reloads; a
      // late result from that account must not speak (#7596). Native never asks.
      if (Platform.OS === 'web' && isBrowserPageRetired()) {
        return;
      }
      const id = String(++nextId);
      const toast: ToastData = {
        id,
        message,
        variant,
        duration: duration ?? (action ? ACTION_DURATION : DEFAULT_DURATION),
        ...(action ? { action } : {}),
      };

      // The toast OWNS the outcome haptic (HIG "Playing haptics"): a caller that
      // shows a success or error toast must not play its own notification haptic
      // as well, or the climber feels it twice.
      if (variant === 'success') {
        hapticSuccess();
      }
      if (variant === 'error') {
        hapticError();
      }

      // VoiceOver ignores `accessibilityLiveRegion` (Android-only), so iOS is told
      // explicitly, once per toast. Android already reads the live region; an
      // announce there would read the message twice.
      if (Platform.OS === 'ios') {
        announceQueued(action ? `${message}, ${action.label}` : message);
      }

      setToasts((prev) => {
        const next = [...prev, toast];
        if (next.length > MAX_VISIBLE_TOASTS) {
          return next.slice(-MAX_VISIBLE_TOASTS);
        }
        return next;
      });
    },
    [],
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((toastItem) => toastItem.id !== id));
  }, []);

  // Stable context value: showToast is a stable useCallback, so memoising the
  // wrapper object keeps every useToast() consumer from re-rendering on each
  // ToastProvider render (toasts state churns as toasts appear/dismiss).
  const value = useMemo<ToastContextValue>(() => ({ showToast }), [showToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {/* This overlay is a root-level JS View, so it renders BEHIND any native
          surface above it — an @expo/ui sheet (ModalSheet / BottomSheetModal) or
          a `presentation: 'modal'` route. Pattern: feedback for an action taken
          INSIDE such a sheet must stay inline (e.g. the sheet's own error slot);
          only call showToast once the sheet is fully dismissed, or it'll be
          invisible behind it. */}
      {/* box-none: the overlay itself never takes a touch. Each toast decides
          for itself, and only one with an action takes taps on its pill. */}
      <View style={styles.overlay} pointerEvents="box-none">
        {toasts.map((toast) => (
          <Toast key={toast.id} toast={toast} onDismiss={dismissToast} />
        ))}
      </View>
    </ToastContext.Provider>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 9999,
  },
});
