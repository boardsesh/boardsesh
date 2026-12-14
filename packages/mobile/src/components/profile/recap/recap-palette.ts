import { brandColorsDark, materialSurfaces, withAlpha } from '@boardsesh/velvet-tokens';

// The recap is dark whatever the app's appearance, like a story: fixed Velvet Send dark tokens,
// never the theme's system colours (on iOS those follow the device, not this screen).
const dark = materialSurfaces.dark;

export const recapColors = {
  ground: dark.background,
  label: dark.label,
  secondaryLabel: dark.secondaryLabel,
  tertiaryLabel: dark.tertiaryLabel,
  separator: dark.separator,
  /** The violet behind the top of every page. Background only: never over board art. */
  wash: withAlpha(brandColorsDark.primaryFill, 0.34),
  washClear: withAlpha(brandColorsDark.primaryFill, 0),
  /** A climbed day, a week's bar, the Share button. White on it clears AA (4.62:1). */
  fill: brandColorsDark.primaryFill,
  /** The busiest week: the tint, so it reads apart from the other bars. */
  accent: brandColorsDark.tint,
  /** An empty day's ring, a zero week, the progress track. */
  quiet: 'rgba(255, 255, 255, 0.18)',
  progressTrack: 'rgba(255, 255, 255, 0.28)',
  progress: '#FFFFFF',
  button: 'rgba(255, 255, 255, 0.14)',
  error: brandColorsDark.error,
} as const;
