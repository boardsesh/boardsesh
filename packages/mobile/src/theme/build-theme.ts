import { Platform, type OpaqueColorValue } from 'react-native';
import type { MD3Theme } from 'react-native-paper';
import type { ThemeOverride, UiVariantPreference } from '@boardsesh/key-value-storage';
import {
  iosSystemColors,
  brandColors,
  brandColorsDark,
  androidFallbackColors,
  materialSurfaces,
  materialSurfaceContainers,
  tertiaryFillFallback,
  tertiaryGroupedBackgroundFallback,
  type MaterialSurfaceContainers,
} from './colors';
import { textStylesByVariant, type TextVariant, type TypeStyle } from './typography';
import { buildPaperTheme } from './paper-theme';
import {
  spacing,
  borderRadius,
  shadows,
  opacity,
  radiiByVariant,
  sheetChromeByVariant,
  materialElevationByLevel,
  type Radii,
  type SheetChrome,
} from './tokens';
import { springs, timing, motionByVariant, type Motion } from './animations';
import type { UiVariant } from './resolve-ui-variant';
import {
  resolveActionColors,
  resolveChartColors,
  resolveHeatRamp,
  resolveSelectionColors,
  resolveStatusColors,
  resolveSurfaces,
  sectionCaptionByVariant,
  type ActionColors,
  type ChartColors,
  type HeatRamp,
  type SectionCaption,
  type SelectionColors,
  type StatusColors,
  type Surfaces,
} from './variants/variant-tokens';
import { variantFeatures, type VariantFeatures } from './variants/variant-features';
import { assertNever } from '../lib/assert-never';

export type ColorScheme = 'light' | 'dark';

/**
 * Resolved brand colours for the current colour scheme. `brandColors` (light) and
 * `brandColorsDark` share the same keys, so either set satisfies this shape.
 */
type ResolvedBrandColors = typeof brandColors | typeof brandColorsDark;

/**
 * Resolved system colors for the current color scheme.
 * On iOS these are PlatformColor (OpaqueColorValue); on Android they are
 * hex/rgba strings. The union matches Icon's `color` prop directly so callers
 * never need `as string` casts when passing these to style props or components.
 */
export type ResolvedSystemColors = {
  background: string | OpaqueColorValue;
  secondaryBackground: string | OpaqueColorValue;
  tertiaryBackground: string | OpaqueColorValue;
  groupedBackground: string | OpaqueColorValue;
  /**
   * The card on a `groupedBackground` page: iOS `secondarySystemGroupedBackground`
   * (white in light, #1C1C1E in dark), the colour a SwiftUI Form draws its rows on,
   * so a hand-built settings page matches the native ones beside it. Android and
   * Material reuse `secondaryBackground`, which already sits a step above their
   * grouped page.
   */
  secondaryGroupedBackground: string | OpaqueColorValue;
  /**
   * A block inside that card, such as a warning: iOS
   * `tertiarySystemGroupedBackground` (#F2F2F7 in light, #2C2C2E in dark).
   * `tertiaryBackground` is white in light, the same as the card, so it can't be
   * used there. Android and Material use `tertiaryGroupedBackgroundFallback`.
   */
  tertiaryGroupedBackground: string | OpaqueColorValue;
  elevatedSurface: string | OpaqueColorValue;
  label: string | OpaqueColorValue;
  secondaryLabel: string | OpaqueColorValue;
  tertiaryLabel: string | OpaqueColorValue;
  separator: string | OpaqueColorValue;
  fill: string | OpaqueColorValue;
  /**
   * Interactive-accent foreground (links, checkmarks, active tab, edit·copy·open).
   * The brand violet on every platform and variant — the same tint the @expo/ui
   * controls use — lifted to #9784FF in dark so it clears AA on near-black. HIG
   * Color: one tint for every interactive element.
   */
  accent: string | OpaqueColorValue;
  /**
   * Error / destructive foreground. iOS Liquid Glass uses `systemRed`, which
   * adapts to dark mode and Increase Contrast; Android and Material use the M3
   * `error` role (the same `brandColors.error` the Paper theme maps).
   */
  error: string | OpaqueColorValue;
  /**
   * Fill for LARGE shapes (grouped cards, section backgrounds): iOS
   * `tertiarySystemFill`, a step lighter than `fill`, which Apple reserves for
   * small controls. Android/Material use a fainter version of the violet fill.
   */
  tertiaryFill: string | OpaqueColorValue;
};

export type Theme = {
  colorScheme: ColorScheme;
  systemColors: ResolvedSystemColors;
  brandColors: ResolvedBrandColors;
  /**
   * Type scale resolved for the current UI variant (Apple HIG on Liquid Glass, M3
   * on Material). Same keys/shape in both variants — only the sizes/weights
   * differ — so it's typed structurally rather than to one variant's literals.
   */
  textStyles: Record<TextVariant, TypeStyle>;
  spacing: typeof spacing;
  borderRadius: typeof borderRadius;
  shadows: typeof shadows;
  opacity: typeof opacity;
  springs: typeof springs;
  timing: typeof timing;
  /**
   * Variant-aware `withTiming` motion (`standard` / `emphasized`): M3 easing curves +
   * standard durations on Material, the prior durations (default ease) on Liquid
   * Glass. Pure data — build the reanimated config with `timingFor` (theme/motion-config).
   */
  motion: Motion;
  themeOverride: ThemeOverride;
  setThemeOverride: (next: ThemeOverride) => Promise<void>;
  /** Resolved visual variant the app renders in ('auto' already resolved). */
  variant: UiVariant;
  /** The user's raw stored preference, including 'auto'. Drives the settings UI. */
  uiVariantPreference: UiVariantPreference;
  setUiVariant: (next: UiVariantPreference) => Promise<void>;
  /** Semantic corner radii for the current variant (control/card/sheet). */
  radii: Radii;
  /** Bottom-sheet chrome (scrim/handle/corners) for the current variant. */
  sheet: SheetChrome;
  /**
   * MD3 colour roles (the full Paper palette: primaryContainer, secondaryContainer,
   * tertiaryContainer, onSurfaceVariant, outlineVariant, and the `elevation`
   * level0–5 Graphite container ladder) for the current colour scheme. Only meaningful
   * on the Material variant — Material-branch app components read these so they
   * match the Paper components without re-deriving roles; Liquid Glass never reads
   * it. Note: react-native-paper 5.15 predates MD3's `surfaceContainer*` tone
   * roles, so use the `elevation.levelN` ladder for surface-container surfaces.
   */
  m3: MD3Theme['colors'];
  /**
   * M3 tonal surface-container ramp ({lowest,low,base,high,level4,highest}) for the
   * current colour scheme. Material surfaces read a role here to express depth by
   * TONE (the canonical M3 mechanism); pair with `materialElevation` for the cast.
   * Only meaningful on Material — Liquid Glass never reads it.
   */
  m3SurfaceContainers: MaterialSurfaceContainers;
  /**
   * M3 elevation casts keyed by level (`level0`–`level5`), each a full ViewStyle
   * (iOS `shadow*` + Android `elevation`). Scheme-independent. Apply on the same
   * view as the tonal background, and never on a view that also carries
   * `overflow: 'hidden'` — Android clips the cast away. `GlassSurface` handles
   * that for you by hoisting a consumer clip onto an inner wrapper.
   */
  materialElevation: typeof materialElevationByLevel;
  /**
   * Semantic foregrounds for action rows / action FABs, resolved per variant:
   * monochrome (`systemColors.label`) on Liquid Glass, tinted by role on Material.
   */
  actionColors: ActionColors;
  /**
   * Page grounds (Velvet Send v2): `plain` for a page of content, `grouped` for a
   * page of inset-grouped rows, each `{ page, card, tile }`. iOS system
   * backgrounds on Liquid Glass (they step up in a sheet on their own), the
   * fallback or Graphite ladder elsewhere. See `Surfaces` in variant-tokens.ts.
   */
  surfaces: Surfaces;
  /**
   * The selected or current item (Velvet Send v2): `label` text, an `accent`
   * checkmark, and the brand fill as the row wash (13% light, 20% dark: the
   * Climbs list's current-climb look). Selection is never violet text.
   */
  selection: SelectionColors;
  /**
   * A status that can't be tapped (Velvet Send v2): a `tertiaryFill` pill with
   * `secondaryLabel` text.
   */
  status: StatusColors;
  /**
   * Plain-string colour palette for chart libraries (gifted-charts) that reject
   * PlatformColor. Mirrors `systemColors` but is always hex/rgba.
   */
  chartColors: ChartColors;
  /**
   * The hold heatmap's five-stop ramp, few → many: one violet hue ordered by
   * luminance for this scheme. See `heatRampByScheme` in variant-tokens.ts.
   */
  heatRamp: HeatRamp;
  /**
   * Opaque ground every Android and web sheet paints (`useSheetBackgroundStyle`). MUST be a plain string —
   * @expo/ui reads `backgroundStyle.backgroundColor` with `typeof === 'string'`
   * and silently drops a PlatformColor, handing you glass back with no error.
   */
  sheetSurface: string;
  /** Section-caption treatment (uppercase / opacity / letter-spacing), per variant. */
  sectionCaption: SectionCaption;
  /** Per-variant feature / content-layout flags (what shows, and where), resolved once. */
  features: VariantFeatures;
  /** Inside `AlwaysDark`: dark whatever the phone is set to. What iOS draws itself has to be told. */
  alwaysDark: boolean;
};

/**
 * Resolve system colors for the current platform and color scheme.
 *
 * On iOS, PlatformColor handles dark mode automatically, so we just
 * pass through the PlatformColor values unchanged.
 *
 * On Android, PlatformColor is not used — we pick from the
 * androidFallbackColors light/dark map.
 */
function resolveSystemColors(colorScheme: ColorScheme, variant: UiVariant): ResolvedSystemColors {
  const brand = resolveBrandColors(colorScheme);
  switch (variant) {
    // Material variant: M3 tonal surfaces on every platform — including iOS 26
    // hardware when the user explicitly chose Material. Drawn opaque (no glass),
    // so we don't use PlatformColor here.
    case 'material':
      return {
        ...materialSurfaces[colorScheme],
        secondaryGroupedBackground: materialSurfaces[colorScheme].secondaryBackground,
        tertiaryGroupedBackground: tertiaryGroupedBackgroundFallback(materialSurfaces[colorScheme], colorScheme),
        error: brand.error,
        tertiaryFill: tertiaryFillFallback[variant][colorScheme],
      };
    case 'liquidGlass': {
      if (Platform.OS === 'ios' && iosSystemColors) {
        return iosSystemColors as ResolvedSystemColors;
      }
      // Android: resolve from the single source of truth for fallback colors.
      const fallback = colorScheme === 'dark' ? androidFallbackColors.dark : androidFallbackColors.light;
      return {
        background: fallback.background,
        secondaryBackground: fallback.secondaryBackground,
        tertiaryBackground: fallback.tertiaryBackground,
        groupedBackground: fallback.groupedBackground,
        secondaryGroupedBackground: fallback.secondaryBackground,
        tertiaryGroupedBackground: tertiaryGroupedBackgroundFallback(fallback, colorScheme),
        elevatedSurface: fallback.elevatedSurface,
        label: fallback.label,
        secondaryLabel: fallback.secondaryLabel,
        tertiaryLabel: fallback.tertiaryLabel,
        separator: fallback.separator,
        fill: fallback.fill,
        accent: fallback.accent,
        error: brand.error,
        tertiaryFill: tertiaryFillFallback[variant][colorScheme],
      };
    }
    // A new UiVariant must declare how its system colours resolve.
    default:
      return assertNever(variant);
  }
}

/**
 * Pick the brand colour set for the current scheme. The dark set lifts the violet
 * tint and brightens semantic tones so brand foregrounds stay legible on near-black.
 */
function resolveBrandColors(colorScheme: ColorScheme): ResolvedBrandColors {
  return colorScheme === 'dark' ? brandColorsDark : brandColors;
}

type ThemePreferences = Pick<Theme, 'themeOverride' | 'setThemeOverride' | 'uiVariantPreference' | 'setUiVariant'>;

type ThemeInputs = {
  colorScheme: ColorScheme;
  variant: UiVariant;
  preferences: ThemePreferences;
  /**
   * For a screen that is dark whatever the phone is set to. It gets plain colours
   * instead of iOS's own, which follow the phone's appearance.
   */
  alwaysDark?: boolean;
};

/** Everything `useTheme()` returns, for one colour scheme and variant. */
export function buildTheme({ colorScheme, variant, preferences, alwaysDark = false }: ThemeInputs): Theme {
  const resolvedSystemColors = resolveSystemColors(colorScheme, alwaysDark ? 'material' : variant);
  const resolvedBrandColors = resolveBrandColors(colorScheme);
  // Hoisted because `sheetSurface` reads from the same resolved palette: the
  // chart palette is the app's plain-string mirror of systemColors, which is
  // exactly what @expo/ui's sheet background needs.
  const resolvedChartColors = resolveChartColors(variant, colorScheme);

  return {
    colorScheme,
    systemColors: resolvedSystemColors,
    brandColors: resolvedBrandColors,
    textStyles: textStylesByVariant[variant],
    spacing,
    borderRadius,
    shadows,
    opacity,
    springs,
    timing,
    motion: motionByVariant[variant],
    ...preferences,
    variant,
    radii: radiiByVariant[variant],
    sheet: sheetChromeByVariant[variant],
    m3: buildPaperTheme(colorScheme).colors,
    m3SurfaceContainers: materialSurfaceContainers[colorScheme],
    materialElevation: materialElevationByLevel,
    actionColors: resolveActionColors(variant, {
      label: resolvedSystemColors.label,
      accent: resolvedSystemColors.accent,
      brandSuccess: resolvedBrandColors.success,
      brandPrimary: resolvedBrandColors.primary,
      error: resolvedSystemColors.error,
    }),
    surfaces: resolveSurfaces(resolvedSystemColors),
    selection: resolveSelectionColors(resolvedSystemColors, resolvedBrandColors.primaryFill, colorScheme),
    status: resolveStatusColors(resolvedSystemColors),
    chartColors: resolvedChartColors,
    heatRamp: resolveHeatRamp(colorScheme),
    sheetSurface: resolvedChartColors.secondaryBackground,
    sectionCaption: sectionCaptionByVariant[variant],
    features: variantFeatures[variant],
    alwaysDark,
  };
}
