// Button — iOS implementation, real SwiftUI via @expo/ui/swift-ui.
//
// One SwiftUI `Button` inside its own `Host`. The emphasis tier picks the native
// button style:
//   filled       → borderedProminent + brand tint. SOLID violet on EVERY surface
//                  and EVERY iOS version — the brand CTA never goes translucent, so
//                  it can't wash out over board art or in near-black dark mode, and
//                  it never touches the iOS-26 `#available` glass gate.
//   outlined/    → glass-as-guest: a neutral Liquid Glass capsule, label-coloured
//                  text (never violet, #7695), on an opaque
//   tonal          surface on iOS 26 (`buttonStyle('glass')`); an EXPLICIT
//                  `bordered` fallback on iOS < 26 (we branch on
//                  `useGlassCapability()` rather than trusting @expo/ui's implicit
//                  glass→`.automatic` degradation, which is a borderless/plain
//                  button, not a solid); and a solid dark-scrim capsule when the
//                  surrounding region declares `over="content"` (board art).
//                  `tonal` aliases `outlined` on iOS (HIG has no tonal idiom).
//   text         → borderless, accent-tinted label.
//
// The native control supplies press feedback, the ≥44pt tap target (floored via
// `frame`), disabled dimming, and the destructive/cancel role + VoiceOver traits.
// We bridge only the brand accent (`expo-ui-modifiers`). `loading` has no native
// equivalent, so it swaps the leading icon for an indeterminate `ProgressView` and
// disables the button. The press/haptic guard lives in Button.logic.ts.

import { Host } from '@expo/ui';
import { Button as SwiftUIButton, HStack, Image, ProgressView, Text } from '@expo/ui/swift-ui';
import {
  accessibilityLabel as accessibilityLabelModifier,
  accessibilityIdentifier,
  buttonBorderShape,
  buttonStyle,
  controlSize,
  disabled as disabledModifier,
  dynamicTypeSize,
  font,
  foregroundStyle,
  frame,
  tint,
  type ModifierConfig,
} from '@expo/ui/swift-ui/modifiers';
import { useGlassCapability } from '../hooks/use-glass-capability';
import { useBoldText } from '../hooks/use-bold-text';
import { useTheme } from '../providers/theme-provider';
import { brandAccentColor } from '../theme/expo-ui-modifiers';
import { overlays } from '../theme/tokens';
import {
  buttonFillAxes,
  buttonLabelWeight,
  buttonMatchContents,
  dynamicTypeSizeCap,
  iosControlSize,
  makeButtonPressHandler,
  resolveButtonMaxFontScale,
  resolveIosButtonStyle,
} from './Button.logic';
import { useButtonSurface } from './Button.surface';
import { iconMap } from './icon-map';
import type { ButtonProps, ButtonSize } from './Button.types';

const TEXT_STYLE: Record<ButtonSize, 'footnote' | 'callout' | 'body'> = {
  small: 'footnote',
  medium: 'callout',
  large: 'body',
};

export function Button({
  title,
  onPress,
  accessibilityLabel,
  variant = 'filled',
  size = 'medium',
  icon,
  disabled = false,
  loading = false,
  haptic = true,
  tintColor,
  minHeight = 44,
  over,
  role = 'default',
  maxFontSizeMultiplier,
  ignoreContainerSafeArea = false,
  testID,
  style,
}: ButtonProps) {
  const { brandColors, radii, colorScheme, systemColors } = useTheme();
  const boldText = useBoldText();
  const supportsGlass = useGlassCapability();
  const surfaceFromContext = useButtonSurface();
  const effectiveOver = over ?? surfaceFromContext;

  const handlePress = makeButtonPressHandler({ onPress, disabled, loading, haptic });

  const fillColor = tintColor ?? brandAccentColor(brandColors);
  const accentColor = tintColor ?? brandColors.primary;
  const isDestructive = role === 'destructive';

  // Per-tier native style, the fill tint (undefined = neutral, no tint), and the
  // content (label/icon/spinner) colour. Destructive lets SwiftUI's `role` paint
  // the system red, so we skip the explicit tint/foregroundStyle there — an
  // explicit colour would defeat the red.
  const nativeStyle = resolveIosButtonStyle({
    variant,
    overContent: effectiveOver === 'content',
    supportsGlass: supportsGlass && effectiveOver !== 'glass',
  });
  // One source for the drawn style, so the label weight below can't disagree
  // with what SwiftUI paints.
  const styleModifier: ModifierConfig = buttonStyle(nativeStyle);
  let fillTint: string | undefined;
  let contentColor: string;
  if (variant === 'filled') {
    fillTint = fillColor;
    contentColor = brandColors.onPrimary;
  } else if (variant === 'text') {
    fillTint = undefined;
    contentColor = effectiveOver === 'content' ? overlays.onScrim : accentColor;
  } else if (effectiveOver === 'content') {
    // outlined / tonal over board art: a solid scrim capsule.
    fillTint = overlays.scrim;
    contentColor = overlays.onScrim;
  } else if (supportsGlass && effectiveOver !== 'glass') {
    // Neutral glass with a neutral label (#7695): violet stays for links,
    // status and selection, so the secondary button never reads as a link.
    fillTint = undefined;
    contentColor = tintColor ?? (systemColors.label as string);
  } else {
    // `bordered`, tinted with the label colour: a neutral capsule, as on glass.
    fillTint = tintColor ?? (systemColors.label as string);
    contentColor = tintColor ?? (systemColors.label as string);
  }

  // Which axes the caller sized for us: a positive `flex`/`width: '100%'` across,
  // a pinned `height` down. An unsized axis is measured by SwiftUI instead
  // (`matchContents`), which is the inline, content-hugging case.
  const fills = buttonFillAxes(style);
  const fillFrame = {
    ...(fills.width ? { maxWidth: Infinity } : {}),
    ...(fills.height ? { maxHeight: Infinity } : {}),
  };

  const resolveWeight = () => {
    if (boldText) {
      if (buttonLabelWeight(nativeStyle) === 'semibold') {
        return 'bold' as const;
      }
      return 'medium' as const;
    }
    return buttonLabelWeight(nativeStyle);
  };
  const labelFont = font({
    textStyle: TEXT_STYLE[size],
    weight: resolveWeight(),
  });
  const modifiers: ModifierConfig[] = [
    styleModifier,
    buttonBorderShape('roundedRectangle', radii.button),
    controlSize(iosControlSize(size, style)),
    labelFont,
    frame({ minHeight, ...fillFrame }),
    disabledModifier(disabled || loading),
    accessibilityLabelModifier(accessibilityLabel ?? title),
    ...(testID ? [accessibilityIdentifier(testID)] : []),
    // Content reaches the full AX range; fixed chrome opts into its own cap.
    dynamicTypeSize({ max: dynamicTypeSizeCap(resolveButtonMaxFontScale(maxFontSizeMultiplier)) }),
  ];
  if (!isDestructive) {
    if (variant === 'text') {
      // A fixed foreground keeps disabled text accent-coloured. Tint lets the
      // native borderless style draw its disabled label, as Settings does.
      modifiers.push(tint(contentColor));
    } else {
      if (fillTint) {
        modifiers.push(tint(fillTint));
      }
      modifiers.push(foregroundStyle(contentColor));
    }
  }

  // The spinner follows the content colour, except destructive (whose content is
  // role-red) — there we tint it the brand error colour so it never vanishes.
  const spinnerColor = isDestructive ? brandColors.error : contentColor;
  const resolveButtonRole = () => {
    if (isDestructive) {
      return 'destructive' as const;
    }
    if (role === 'cancel') {
      return 'cancel' as const;
    }
    return undefined;
  };
  const buttonRole = resolveButtonRole();

  // `ignoreSafeArea="keyboard"`: every Host is its own UIHostingController,
  // and by default SwiftUI insets its content for any part of the keyboard
  // that overlaps it. Keyboard avoidance belongs to the React Native layout
  // (the sheets' KeyboardAvoidingView), not to each button: a per-button inset
  // only squeezes the label, and glass and borderedProminent respond to that
  // squeeze differently (#5663).
  //
  // `"all"` (opt-in, `ignoreContainerSafeArea`): a host that mounts while it
  // is scrolled above the top of the screen also takes the container's
  // safe-area inset and keeps it, so its label draws below its own frame once
  // it scrolls back. Seen on a button in the Climbs list header that mounted
  // while the list was scrolled, on an iPhone SE simulator.
  const renderLeadingAccessory = () => {
    if (loading) {
      return <ProgressView modifiers={[tint(spinnerColor)]} />;
    }
    if (icon) {
      return (
        // The label's own font, so the symbol is sized by the button's size
        // and Dynamic Type, as a SwiftUI Label is. Without one, @expo/ui
        // draws every symbol at a fixed 24pt.
        <Image systemName={iconMap[icon].ios} modifiers={[labelFont]} />
      );
    }
    return null;
  };
  return (
    <Host
      matchContents={buttonMatchContents(style)}
      ignoreSafeArea={ignoreContainerSafeArea ? 'all' : 'keyboard'}
      colorScheme={colorScheme}
      style={style}
      testID={testID}
    >
      <SwiftUIButton role={buttonRole} onPress={handlePress} modifiers={modifiers}>
        {/* The fill frame is repeated on the LABEL because that is the view
            `.buttonStyle()` paints its background around — see buttonFillAxes.
            The copy on the Button itself only keeps the tap target honest. */}
        <HStack spacing={6} modifiers={fills.width || fills.height ? [frame(fillFrame)] : undefined}>
          {renderLeadingAccessory()}
          <Text>{title}</Text>
        </HStack>
      </SwiftUIButton>
    </Host>
  );
}
