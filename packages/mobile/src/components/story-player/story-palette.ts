import { brandColorsDark, materialSurfaces, withAlpha } from '@boardsesh/velvet-tokens';

// A story is dark whatever the app's appearance: fixed Velvet Send dark tokens, never the
// theme's system colours (on iOS those follow the device, not this screen). Contrast on the
// wash's darkest violet (#2C2251): label 12.3:1, secondary label 6.7:1. Tertiary text reads
// 5.97:1 on the ground but 4.46:1 on that violet, so it stays below the wash. Text on `fill`
// is `onFill` (white, 4.62:1); the label grey on it is only 3.95:1.
const dark = materialSurfaces.dark;

export const storyColors = {
  ground: dark.background,
  label: dark.label,
  secondaryLabel: dark.secondaryLabel,
  tertiaryLabel: dark.tertiaryLabel,
  separator: dark.separator,
  /** A raised card on the ground, the closing summary. */
  card: dark.secondaryBackground,
  /** The violet behind the top of every page. Background only: never over board art. */
  wash: withAlpha(brandColorsDark.primaryFill, 0.28),
  washClear: withAlpha(brandColorsDark.primaryFill, 0),
  /** A filled shape: a climbed day, a bar, the prominent top-bar action. White on it clears AA (4.62:1). */
  fill: brandColorsDark.primaryFill,
  onFill: brandColorsDark.onPrimary,
  /** The tint, to set one shape apart from its neighbours (the busiest week). */
  accent: brandColorsDark.tint,
  /** An empty day's ring, a week still to come, the track under a bar. */
  quiet: 'rgba(255, 255, 255, 0.18)',
  progressTrack: 'rgba(255, 255, 255, 0.28)',
  progress: '#FFFFFF',
  /** The close button's circle. */
  chromeFill: 'rgba(255, 255, 255, 0.14)',
  error: brandColorsDark.error,
} as const;
