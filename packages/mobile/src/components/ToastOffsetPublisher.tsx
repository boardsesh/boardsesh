import { useEffect } from 'react';
import { useFloatingMessageBottom } from '../hooks/use-floating-message-bottom';
import { publishToastBottomOffset } from '../lib/toast-offset-store';

/**
 * Publishes the toast offset for `Toast`, which renders above this provider.
 * Where a toast floats is `computeFloatingMessageBottom`'s to say, the same rule
 * the snackbars follow. Mount ONCE inside `BottomChromeMetricsProvider`, at the
 * root (outside the tabs), so the safe-area inset is the window's. Renders nothing.
 */
export function ToastOffsetPublisher() {
  const offset = useFloatingMessageBottom();
  useEffect(() => {
    publishToastBottomOffset(offset);
  }, [offset]);
  return null;
}
