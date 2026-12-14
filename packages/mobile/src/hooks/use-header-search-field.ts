import { useEffect, useMemo, useRef, type RefObject } from 'react';
import type { NativeStackNavigationOptions } from 'expo-router';
import type { SearchBarCommands, SearchBarPlacement } from 'react-native-screens';
import { visibleSearchTextNeedsSync } from '../lib/search-name';

export type HeaderSearchBarOptions = NonNullable<NativeStackNavigationOptions['headerSearchBarOptions']>;

export type HeaderSearchFieldOptions = {
  /** Off, no field. */
  enabled: boolean;
  /** Filled with the native field once it mounts, so the caller can focus it. */
  fieldRef: RefObject<SearchBarCommands | null>;
  placeholder: string;
  /** The committed search term. */
  name: string;
  /** The term has been restored, so `name` is the one to show. */
  searchReady: boolean;
  /**
   * The term as typed but not yet committed, else the committed one. Without
   * it every committed change may re-seed the field.
   */
  readPendingName?: () => string;
  /** Debounced: commits the trimmed text after a pause. */
  onChangeText: (text: string) => void;
  /** The keyboard's Search key: commit what is typed now. Without it the key only closes the keyboard. */
  onSubmit?: () => void;
  /** Cancel (iOS): empty the term at once. */
  onClear: () => void;
  /**
   * Collapsing the field (Android's back arrow, the web header's cancel) also
   * calls `onClear`. Off by default: a screen that shows the term nowhere else
   * turns it on, so a collapsed field never filters out of sight.
   */
  clearOnClose?: boolean;
  onFocus?: () => void;
  /**
   * Where UIKit puts the field (iOS 16+). `automatic` by default; `stacked`
   * keeps it under the title, in the bar, and never in the bottom toolbar.
   */
  placement?: SearchBarPlacement;
};

// How often, 50 ms apart, the field is retried while the native bar is not yet
// attached to its ref (first mount, or the screen remounting).
const SYNC_ATTEMPTS = 6;
const SYNC_RETRY_MS = 50;

/**
 * A search field in the native navigation bar (`headerSearchBarOptions`): the
 * UISearchController on iOS, the app bar's search action on Android, and the
 * JS header's search on the web. Returns the options to hand the screen, or
 * `undefined` when `enabled` is off.
 *
 * The field keeps the raw text typed into it. When the term changes anywhere
 * else (a filter sheet, a token, Reset, a board switch restoring a search), the
 * field is re-seeded, but never while the climber is mid-typing a term of their
 * own.
 */
export function useHeaderSearchField(options: HeaderSearchFieldOptions): HeaderSearchBarOptions | undefined {
  const { enabled, placeholder, name, searchReady, fieldRef, placement = 'automatic', clearOnClose = false } = options;
  const latest = useRef(options);
  latest.current = options;
  const visibleTextRef = useRef('');

  useEffect(() => {
    if (!enabled || !searchReady) {
      return;
    }
    let cancelled = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const needsSync = () =>
      (latest.current.readPendingName?.() ?? name) === name && visibleSearchTextNeedsSync(visibleTextRef.current, name);
    const sync = () => {
      timer = null;
      if (cancelled || !needsSync()) {
        return;
      }
      const field = fieldRef.current;
      if (field) {
        // setText does not call onChangeText, so this never re-arms the debounce.
        field.setText(name);
        visibleTextRef.current = name;
        return;
      }
      attempts += 1;
      if (attempts < SYNC_ATTEMPTS) {
        timer = setTimeout(sync, SYNC_RETRY_MS);
      }
    };
    sync();
    return () => {
      cancelled = true;
      if (timer !== null) {
        clearTimeout(timer);
      }
    };
  }, [enabled, searchReady, name, fieldRef]);

  return useMemo((): HeaderSearchBarOptions | undefined => {
    if (!enabled) {
      return undefined;
    }
    const clear = () => {
      visibleTextRef.current = '';
      latest.current.onClear();
    };
    return {
      ref: fieldRef,
      placement,
      // UIKit would otherwise move an automatic field into the bottom toolbar.
      ...(placement === 'stacked' ? { allowToolbarIntegration: false } : null),
      placeholder,
      autoCapitalize: 'none',
      hideWhenScrolling: false,
      obscureBackground: false,
      onChangeText: (event) => {
        const text = event.nativeEvent.text ?? '';
        visibleTextRef.current = text;
        latest.current.onChangeText(text);
      },
      onSearchButtonPress: () => {
        latest.current.onSubmit?.();
        fieldRef.current?.blur();
      },
      onCancelButtonPress: () => {
        clear();
        fieldRef.current?.clearText();
      },
      ...(clearOnClose ? { onClose: clear } : null),
      onFocus: () => latest.current.onFocus?.(),
    };
  }, [enabled, placeholder, fieldRef, placement, clearOnClose]);
}
