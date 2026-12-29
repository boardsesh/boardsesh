import type { ComponentProps } from 'react';
import { I18nManager, Platform } from 'react-native';
import { Appbar } from 'react-native-paper';
import { MaterialDesignIcon } from '../MaterialDesignIcon';
import { MaterialAppBarAction } from './MaterialAppBarAction';

type MaterialAppbarBackActionProps = ComponentProps<typeof Appbar.BackAction>;

function backIcon({ size, color }: { size: number; color: string }) {
  return (
    <MaterialDesignIcon
      name={I18nManager.getConstants().isRTL ? 'arrow-right' : 'arrow-left'}
      size={size}
      color={color}
      aria-hidden
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}

/** Paper's Android back icon must use the same registration gate as other glyphs. */
export function MaterialAppbarBackAction({ accessibilityLabel = 'Back', ...props }: MaterialAppbarBackActionProps) {
  // Paper's iOS back chevron is a bundled image, so keep its native sizing and appearance.
  if (Platform.OS === 'ios') {
    return <Appbar.BackAction {...props} accessibilityLabel={accessibilityLabel} />;
  }
  return <MaterialAppBarAction {...props} accessibilityLabel={accessibilityLabel} icon={backIcon} isLeading />;
}

// Paper's Header identifies back actions before rendering their inner component.
MaterialAppbarBackAction.displayName = 'Appbar.BackAction';
