import type { ComponentProps } from 'react';
import { useTheme } from '../providers/theme-provider';
import type { UiVariant } from '../theme/resolve-ui-variant';
import { selectByVariant } from '../theme/variants/select-by-variant';
import { Icon } from './Icon';

type NavigationChevronProps = Omit<ComponentProps<typeof Icon>, 'name'> & {
  /** The tap leaves the app. Liquid Glass keeps its chevron; Material draws the outward arrow. */
  leavesApp?: boolean;
};

const HIDES_CHEVRON = { liquidGlass: false, material: true } as const satisfies Record<UiVariant, boolean>;

/** For a row that gives its chevron a slot of its own (`ListRow`), so Material leaves no gap. */
export function hidesNavigationChevron(variant: UiVariant): boolean {
  return selectByVariant(variant, HIDES_CHEVRON);
}

/**
 * The trailing chevron of a row or text action that opens another screen. It is
 * the iOS list idiom: on Material the row's ripple says it can be tapped, so
 * nothing is drawn. Not for a neutral tappable `Card`, which has no ripple on
 * Material and keeps its chevron there, nor for a chevron that is itself the
 * control (a stepper, a scrubber) or shows expanded state
 * (`SectionDisclosureChevron`).
 */
export function NavigationChevron({ size = 16, color, leavesApp = false, ...icon }: NavigationChevronProps) {
  const { systemColors, variant } = useTheme();
  const tint = color ?? systemColors.tertiaryLabel;
  if (hidesNavigationChevron(variant)) {
    return leavesApp ? <Icon {...icon} name="open.external" size={size} color={tint} /> : null;
  }
  return <Icon {...icon} name="chevron.right" size={size} color={tint} />;
}
