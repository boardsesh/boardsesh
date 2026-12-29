import { useCallback } from 'react';
import { useTheme } from '../../providers/theme-provider';
import { hapticLight } from '../../lib/haptics';
import { Icon } from '../Icon';
import { iconMap } from '../icon-map';
import { GlassToolbarAction, toolbarGlyphSize, useToolbarActionSize } from './GlassActionToolbar';
import { MaterialAppBarAction } from './MaterialAppBarAction';

/** A root header's search control: what a tap opens, and what VoiceOver calls it. */
export type ChromeSearchAction = {
  onPress: () => void;
  accessibilityLabel: string;
};

/**
 * The magnifier in a root header's trailing island (Discover's playlist search,
 * #8387). Climbs owns the tab bar's search role, so Discover's search is a
 * glyph that pushes its own screen, not a second search field in the bar.
 */
export function SearchToolbarAction({ onPress, accessibilityLabel }: ChromeSearchAction) {
  const { systemColors } = useTheme();
  const actionSize = useToolbarActionSize();
  const handlePress = useCallback(() => {
    hapticLight();
    onPress();
  }, [onPress]);
  return (
    <GlassToolbarAction onPress={handlePress} accessibilityLabel={accessibilityLabel}>
      <Icon
        maxFontSizeMultiplier={1}
        name="search"
        size={toolbarGlyphSize(22, actionSize)}
        color={systemColors.label}
      />
    </GlassToolbarAction>
  );
}

/** The Material app bar's search action. */
export function MaterialSearchAction({ onPress, accessibilityLabel }: ChromeSearchAction) {
  return (
    <MaterialAppBarAction icon={iconMap.search.android} onPress={onPress} accessibilityLabel={accessibilityLabel} />
  );
}
