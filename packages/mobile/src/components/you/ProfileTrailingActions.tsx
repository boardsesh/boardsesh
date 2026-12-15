// The one-scroll Profile's trailing actions when there is no native bar (#8682): the Logbook button,
// then Share. The Logbook comes first so Share keeps its place at the trailing edge, as Discover's
// magnifier does for the board and the bulb. Both sit in one glass island on Liquid Glass; on
// Material the Logbook is the same bare glyph button as Share beside it. The native-bar version is
// two items in `ProfileTopChrome`.
import { useCallback } from 'react';
import { hapticLight } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { GlassActionToolbar } from '../chrome';
import { GlassToolbarAction, toolbarGlyphSize, useToolbarActionSize } from '../chrome/GlassActionToolbar';
import { ChromeIconButton } from '../ChromeIconButton';
import { Icon } from '../Icon';

export type ProfileTrailingAction = { onPress: () => void; accessibilityLabel: string };

type ProfileTrailingActionsProps = {
  logbook: ProfileTrailingAction;
  /** Missing until the share link is known (offline, or while the account loads). */
  share?: ProfileTrailingAction;
};

function ToolbarGlyph({ name, action }: { name: 'logbook' | 'share'; action: ProfileTrailingAction }) {
  const { systemColors } = useTheme();
  const actionSize = useToolbarActionSize();
  const { onPress } = action;
  const handlePress = useCallback(() => {
    hapticLight();
    onPress();
  }, [onPress]);
  return (
    <GlassToolbarAction onPress={handlePress} accessibilityLabel={action.accessibilityLabel}>
      <Icon maxFontSizeMultiplier={1} name={name} size={toolbarGlyphSize(22, actionSize)} color={systemColors.label} />
    </GlassToolbarAction>
  );
}

export function GlassProfileTrailingActions({ logbook, share }: ProfileTrailingActionsProps) {
  return (
    <GlassActionToolbar actionCount={share ? 2 : 1}>
      <ToolbarGlyph name="logbook" action={logbook} />
      {share ? <ToolbarGlyph name="share" action={share} /> : null}
    </GlassActionToolbar>
  );
}

/** Material's Logbook button: the app bar's bare action glyph, like Share after it. */
export function MaterialLogbookAction({ onPress, accessibilityLabel }: ProfileTrailingAction) {
  return (
    <ChromeIconButton
      icon="logbook"
      role="action"
      appearance="bare"
      onPress={onPress}
      accessibilityLabel={accessibilityLabel}
    />
  );
}
