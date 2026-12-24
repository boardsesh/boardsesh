import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Appearance, Platform, useColorScheme } from 'react-native';
import {
  THEME_OVERRIDE_KEY,
  isThemeOverride,
  type ThemeOverride,
  UI_VARIANT_KEY,
  isUiVariantPreference,
  type UiVariantPreference,
  type KeyValueStorage,
} from '@boardsesh/key-value-storage';
import { buildTheme, type ColorScheme, type ResolvedSystemColors, type Theme } from '../theme/build-theme';
import { NeutralRippleInkContext } from '../theme/neutral-ripple-context';
import { resolveUiVariant, type UiVariant } from '../theme/resolve-ui-variant';
import type { TextVariant } from '../theme/typography';
import { secureStorePreferences } from '../lib/preferences/secure-store-adapter';
import { syncDocumentAppearance } from '../lib/theme/document-appearance';

const ThemeContext = createContext<Theme | null>(null);

/**
 * The resolved colour scheme on its own, so hot leaves can read it without
 * subscribing to the whole theme object.
 *
 * Deliberately NOT react-native's `useColorScheme()`: that follows the OS trait
 * collection, and on Android it does not track `Appearance.setColorScheme`, so a
 * user running the app's own Dark theme on a light-mode phone reads back
 * 'light'. Anything picking assets or colours by scheme must use this instead —
 * see useNativeClimbRender, where getting it wrong silently served the light
 * board art on a dark screen (issue #3885).
 *
 * A separate context rather than a field on `Theme` because the consumer is
 * inside every virtualized list row: this value changes only when the user
 * actually switches theme, whereas the theme object also carries variant,
 * spacing and animation config.
 */
const ColorSchemeContext = createContext<ColorScheme>('light');

/** The app's resolved colour scheme, honouring the in-app theme override. */
export function useAppColorScheme(): ColorScheme {
  return useContext(ColorSchemeContext);
}

type ThemeProviderProps = {
  children: ReactNode;
  initialTheme?: ThemeOverride;
  initialVariant?: UiVariantPreference;
  /** Null keeps appearance in memory, for previews and embedded surfaces. */
  preferences?: KeyValueStorage | null;
};

export function ThemeProvider({
  children,
  initialTheme = Platform.OS === 'web' ? 'dark' : 'system',
  initialVariant = 'auto',
  preferences = secureStorePreferences,
}: ThemeProviderProps) {
  const deviceColorScheme = useColorScheme();
  const [themeOverride, setThemeOverrideState] = useState<ThemeOverride>(initialTheme);
  const [uiVariantPreference, setUiVariantPreferenceState] = useState<UiVariantPreference>(initialVariant);
  // Guards the hydration effect against stomping a user choice that lands
  // before the SecureStore read resolves (a tap on a settings toggle can
  // beat the keychain read on a cold launch).
  const hasUserChosenRef = useRef(false);
  const hasUserChosenVariantRef = useRef(false);

  useEffect(() => {
    if (preferences === null) {
      return;
    }
    let cancelled = false;
    preferences
      .get<ThemeOverride>(THEME_OVERRIDE_KEY)
      .then((value) => {
        if (cancelled || hasUserChosenRef.current) {
          return;
        }
        if (isThemeOverride(value)) {
          setThemeOverrideState(value);
        }
      })
      .catch(() => {
        // Storage read can fail if the platform store is unavailable (rare).
        // Keep the platform launch default rather than crashing: dark on web,
        // system-following on native.
      });
    preferences
      .get<UiVariantPreference>(UI_VARIANT_KEY)
      .then((value) => {
        if (cancelled || hasUserChosenVariantRef.current) {
          return;
        }
        if (isUiVariantPreference(value)) {
          setUiVariantPreferenceState(value);
        }
      })
      .catch(() => {
        // Same rationale as the theme override read — stay on 'auto'.
      });
    return () => {
      cancelled = true;
    };
  }, [preferences]);

  // Drive the native Appearance so the override actually flips iOS
  // `PlatformColor` (which follows the native trait collection, not our JS
  // `colorScheme`). 'unspecified' = follow the OS. Without this, a non-system
  // choice would leave iOS system colours on the OS scheme. Keep
  // `userInterfaceStyle: 'automatic'` in app.config.ts so this can take effect.
  useEffect(() => {
    if (Platform.OS !== 'web') {
      Appearance.setColorScheme(themeOverride === 'system' ? 'unspecified' : themeOverride);
    }
  }, [themeOverride]);

  const colorScheme: ColorScheme = useMemo(() => {
    if (themeOverride === 'light') {
      return 'light';
    }
    if (themeOverride === 'dark') {
      return 'dark';
    }
    return deviceColorScheme === 'dark' ? 'dark' : 'light';
  }, [themeOverride, deviceColorScheme]);

  const setThemeOverride = useCallback(
    async (next: ThemeOverride) => {
      hasUserChosenRef.current = true;
      setThemeOverrideState(next);
      try {
        await preferences?.set(THEME_OVERRIDE_KEY, next);
      } catch (error) {
        // Storage write failed (rare); leave the in-memory state on the user's
        // pick so the session reflects it, and log so we notice if this happens
        // consistently. Reverting on write failure would be worse — the toggle
        // would visibly snap back, which the user reads as a broken UI.
        // eslint-disable-next-line no-console
        console.warn('[theme-provider] Failed to persist theme override', error);
      }
    },
    [preferences],
  );

  const setUiVariant = useCallback(
    async (next: UiVariantPreference) => {
      hasUserChosenVariantRef.current = true;
      setUiVariantPreferenceState(next);
      try {
        await preferences?.set(UI_VARIANT_KEY, next);
      } catch (error) {
        // See setThemeOverride — keep the in-memory pick on write failure.
        // eslint-disable-next-line no-console
        console.warn('[theme-provider] Failed to persist UI variant', error);
      }
    },
    [preferences],
  );

  // 'auto' follows the platform aesthetic: Liquid Glass on every iPhone (the blur
  // fallback covers iOS < 26), Material on Android. Read Platform.OS inside the memo
  // — it's a process constant, so listing it as a dep would read as reactive when it
  // never changes. The synchronous check lets the first paint resolve 'auto' without
  // waiting on the async SecureStore read. Whether real iOS 26 glass chrome renders
  // is a separate, downstream concern (useGlassCapability / useEffectiveSurfaceMode).
  const variant = useMemo<UiVariant>(
    () => resolveUiVariant(uiVariantPreference, Platform.OS === 'ios'),
    [uiVariantPreference],
  );

  const theme = useMemo<Theme>(
    () =>
      buildTheme({
        colorScheme,
        variant,
        preferences: { themeOverride, setThemeOverride, uiVariantPreference, setUiVariant },
      }),
    [colorScheme, variant, themeOverride, setThemeOverride, uiVariantPreference, setUiVariant],
  );

  useEffect(() => {
    const backgroundColor = theme.systemColors.background;
    if (typeof backgroundColor === 'string') {
      syncDocumentAppearance(colorScheme, backgroundColor);
    }
  }, [colorScheme, theme.systemColors.background]);

  // Material ripples are a grey onSurface state layer on the Graphite surfaces;
  // Liquid Glass keeps the legacy brand ripple (null).
  const neutralRippleInk = variant === 'material' ? theme.m3.onSurface : null;

  // React 19 context provider syntax (Expo SDK 53+ / React 19)
  return (
    <ThemeContext value={theme}>
      <ColorSchemeContext value={colorScheme}>
        <NeutralRippleInkContext value={neutralRippleInk}>{children}</NeutralRippleInkContext>
      </ColorSchemeContext>
    </ThemeContext>
  );
}

/**
 * A dark screen on any phone, such as a video player. Everything inside reads a
 * dark theme made of plain colours, because iOS's own would follow the phone.
 */
export function AlwaysDark({ children }: { children: ReactNode }) {
  const { variant, themeOverride, setThemeOverride, uiVariantPreference, setUiVariant } = useTheme();
  const theme = useMemo(
    () =>
      buildTheme({
        colorScheme: 'dark',
        variant,
        fixedColors: true,
        preferences: { themeOverride, setThemeOverride, uiVariantPreference, setUiVariant },
      }),
    [variant, themeOverride, setThemeOverride, uiVariantPreference, setUiVariant],
  );
  return (
    <ThemeContext value={theme}>
      <ColorSchemeContext value="dark">
        <NeutralRippleInkContext value={variant === 'material' ? theme.m3.onSurface : null}>
          {children}
        </NeutralRippleInkContext>
      </ColorSchemeContext>
    </ThemeContext>
  );
}

/**
 * Access the current theme. Must be called inside a ThemeProvider.
 */
export function useTheme(): Theme {
  const theme = useContext(ThemeContext);
  if (theme === null) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return theme;
}

/**
 * Access the theme without throwing when no provider is mounted. Returns null
 * outside a ThemeProvider — used by low-level primitives (e.g. Text) that may
 * render before providers mount, such as the root error boundary.
 */
export function useOptionalTheme(): Theme | null {
  return useContext(ThemeContext);
}

export type { Theme, ColorScheme, ResolvedSystemColors, TextVariant, UiVariant };
