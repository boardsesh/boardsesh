import { useEffect, useRef } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { PressableSurface } from './PressableSurface';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { Snackbar } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from './Text';
import { Icon } from './Icon';
import type { IconName } from './icon-map';
import { blendOpaque, withAlpha } from '../theme/colors';
import { borderRadius, spacing } from '../theme/tokens';
import { useTheme } from '../providers/theme-provider';
import { createVariantComponent } from '../theme/variants';
import { usePublishedToastBottomOffset } from '../lib/toast-offset-store';
import { TabBarHideFollower } from './navigation/TabBarHideFollower';

export type ToastVariant = 'success' | 'error' | 'info' | 'warning';

/** One tappable word on a toast ("Open"). Tapping it runs `onPress` and dismisses. */
export type ToastAction = {
  label: string;
  onPress: () => void;
};

export type ToastData = {
  id: string;
  message: string;
  variant: ToastVariant;
  duration: number;
  action?: ToastAction;
};

type ToastProps = {
  toast: ToastData;
  onDismiss: (id: string) => void;
};

// The icon glyph is static, but the colour must be scheme-aware: the `colorKey`
// names a `brandColors` field resolved from `useTheme()` at render so dark mode
// lifts to the brighter brand tones.
const VARIANT_CONFIG: Record<ToastVariant, { icon: IconName; colorKey: 'success' | 'error' | 'primary' | 'warning' }> =
  {
    success: { icon: 'success', colorKey: 'success' },
    error: { icon: 'error', colorKey: 'error' },
    info: { icon: 'info', colorKey: 'primary' },
    warning: { icon: 'warning', colorKey: 'warning' },
  };

/**
 * Toast routes to a Material 3 Paper Snackbar on the Material variant, and to the
 * existing Liquid-Glass/HIG pill on the Liquid Glass variant. The public prop API
 * is identical for both, so ToastProvider never changes.
 */
export const Toast = createVariantComponent('Toast', { liquidGlass: ToastGlass, material: ToastMaterial });

/**
 * Where a toast floats, as `ToastOffsetPublisher` computed it from the shared
 * bottom-chrome metrics (see that file for the rules). Toasts render from
 * ToastProvider, above BottomChromeMetricsProvider, so the value arrives
 * through a module store. Before the first publish, sit on the root inset.
 */
function useToastBottomOffset(): number {
  const published = usePublishedToastBottomOffset();
  const insets = useSafeAreaInsets();
  return published ?? insets.bottom + spacing[2];
}

function ToastMaterial({ toast, onDismiss }: ToastProps) {
  const { systemColors, colorScheme, brandColors } = useTheme();
  const bottomOffset = useToastBottomOffset();
  const config = VARIANT_CONFIG[toast.variant];
  const variantColor = brandColors[config.colorKey];

  // Paper drives its own auto-dismiss timer off `duration` + `onDismiss`, so we
  // don't run a manual setTimeout on the Material path (it would double-fire).
  // The glass toast has no tappable affordance, so we omit Paper's trailing
  // icon-dismiss button to keep the same auto-dismiss-only interaction. Paper's
  // wrapper is pointerEvents="box-none", so taps outside the pill reach content
  // behind it — matching the glass path's absoluteFill/box-none wrapper.
  // `bottom` already counts the safe area; Paper's own wrapper padding would add it again.
  const wrapperStyle: ViewStyle = { bottom: bottomOffset, paddingBottom: 0 };

  // Carry the same variant cue as the glass pill: an opaque brand-hued wash over
  // the surface (legible while floating over content) plus a leading icon and
  // adaptive system label. Passing our own content node lets us own the icon and
  // text colour rather than inheriting Paper's inverse-surface text colour.
  // `secondaryBackground as string`: on the Material path themed colours resolve
  // from materialSurfaces (hex strings on every platform), never a PlatformColor
  // opaque ref; blendOpaque also returns its background unchanged for non-hex
  // input, so the cast is safe.
  const backgroundColor = blendOpaque(
    variantColor,
    systemColors.secondaryBackground as string,
    colorScheme === 'dark' ? 0.24 : 0.15,
  );

  const { action } = toast;

  return (
    <TabBarHideFollower>
      {/* A toast with no action takes no touches at all; one with an action
          takes them on the snackbar only (Paper's wrapper is box-none). */}
      <View style={StyleSheet.absoluteFill} pointerEvents={action ? 'box-none' : 'none'}>
        <Snackbar
          visible
          onDismiss={() => onDismiss(toast.id)}
          duration={toast.duration}
          wrapperStyle={wrapperStyle}
          style={{ backgroundColor }}
          action={
            action
              ? {
                  label: action.label,
                  onPress: () => {
                    onDismiss(toast.id);
                    action.onPress();
                  },
                  textColor: variantColor as string,
                }
              : undefined
          }
        >
          {/* role + assertive live region sit on our content node, not the Snackbar
          root (Paper owns that and sets its own polite region). The glass path
          puts them on its container; here the content View is the equivalent
          announced node, so TalkBack reads the message assertively either way. */}
          <View style={styles.materialContent} accessibilityRole="alert" accessibilityLiveRegion="assertive">
            <Icon name={config.icon} size={18} color={variantColor} />
            <Text variant="subheadline" color={systemColors.label} style={styles.message} numberOfLines={2}>
              {toast.message}
            </Text>
          </View>
        </Snackbar>
      </View>
    </TabBarHideFollower>
  );
}

// Liquid Glass / HIG toast.
function ToastGlass({ toast, onDismiss }: ToastProps) {
  const { systemColors, colorScheme, brandColors } = useTheme();
  const bottomOffset = useToastBottomOffset();
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const config = VARIANT_CONFIG[toast.variant];
  const variantColor = brandColors[config.colorKey];

  useEffect(() => {
    timerRef.current = setTimeout(() => onDismiss(toast.id), toast.duration);
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, [toast.id, toast.duration, onDismiss]);

  // Opaque themed pill keeps the toast legible over any content; the brand-hued
  // wash on top carries the variant cue. Bump the wash alpha in dark mode where
  // a 15% tint barely registers.
  const tintColor = withAlpha(variantColor, colorScheme === 'dark' ? 0.24 : 0.15);
  const { action } = toast;

  return (
    <TabBarHideFollower>
      <Animated.View
        // Only a toast with an action takes touches; a plain one lets taps through.
        pointerEvents={action ? 'auto' : 'none'}
        entering={FadeIn.duration(200)}
        exiting={FadeOut.duration(200)}
        style={[
          styles.container,
          {
            bottom: bottomOffset,
            backgroundColor: systemColors.secondaryBackground,
          },
        ]}
        accessibilityRole="alert"
        accessibilityLiveRegion="assertive"
      >
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: tintColor }]} />
        <Icon name={config.icon} size={18} color={variantColor} />
        <Text variant="subheadline" color={systemColors.label} style={styles.message} numberOfLines={2}>
          {toast.message}
        </Text>
        {action ? (
          <PressableSurface
            onPress={() => {
              onDismiss(toast.id);
              action.onPress();
            }}
            accessibilityRole="button"
            accessibilityLabel={action.label}
            hitSlop={12}
            style={styles.action}
          >
            <Text variant="headline" color={variantColor}>
              {action.label}
            </Text>
          </PressableSurface>
        ) : null}
      </Animated.View>
    </TabBarHideFollower>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
    borderRadius: borderRadius.full,
    overflow: 'hidden',
    zIndex: 9999,
  },
  message: {
    flexShrink: 1,
  },
  action: {
    minHeight: 44,
    justifyContent: 'center',
    paddingStart: spacing[2],
  },
  materialContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
});
