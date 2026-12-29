import { memo, useCallback, useMemo, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSegmentsInSight } from '../../lib/see-through-screen';
import { SidebarDestinations } from './SidebarDestinations';
import { HomeTabGlyph } from '../task-progress/HomeTabGlyph';
import { useHomeTabStatus } from '../../lib/long-tasks/use-home-tab-status';
import { GlassSurface } from '../GlassSurface';
import { PressableSurface } from '../PressableSurface';
import { SidebarWallCell } from './SidebarWallCell';
import { Icon } from '../Icon';
import { Text } from '../Text';
import type { IconName } from '../icon-map';
import { useTheme } from '../../providers/theme-provider';
import { hapticSelection } from '../../lib/haptics';
import { tabsActiveSegment } from '../../lib/route-segments';
import {
  SIDEBAR_WIDTH,
  SIDEBAR_NAV_PILL_HEIGHT,
  SIDEBAR_NAV_PILL_WIDTH,
  SIDEBAR_NAV_ICON_SIZE,
} from '../../theme/layout';
import { spacing, borderRadius } from '../../theme/tokens';

/**
 * iPad adaptive-shell sidebar — the glass left rail that replaces the bottom tab
 * bar at `regular` width (see `size-class.ts`). It drives navigation through the
 * global Expo Router `router` (so it needs no tab-navigator context) and reads
 * the focused tab from `useSegments()[1]` — segment 0 is the `(tabs)` group.
 * Compact width never mounts this; `_layout.tsx` renders the native tab bar
 * there, so the phone UI is unchanged.
 *
 * The selected-climb pane lives to the right of this rail; the bottom
 * PersistentQueueBar stays compact-only. The rail owns only navigation plus the
 * compact board-presence cell.
 */

type SidebarDestination = {
  /** Tab route segment under `(tabs)` — also the active-state key. */
  segment: string;
  /** Router path (typed routes are off, so a plain string is the href). */
  href: string;
  icon: IconName;
  label: string;
};

const SidebarItem = memo(function SidebarItem({
  destination,
  focused,
  onPress,
}: {
  destination: SidebarDestination;
  focused: boolean;
  onPress: (destination: SidebarDestination) => void;
}) {
  const { systemColors } = useTheme();
  // Pointer-hover and keyboard-focus are tracked separately (both no-op on touch):
  // hovering and focusing each light the same "active-ish" cue — brighter glyph,
  // filled pill — but a hover-out must not drop the highlight while the item still
  // holds keyboard focus, so we OR two independent flags instead of sharing one.
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const active = focused || isHovered || isFocused;
  // Neutral chrome glyphs, matching NativeTabs / MaterialTabBar (the systemFill
  // pill is the sole active affordance, not a brand tint). See
  // docs/design/ai-design-guidelines.md — chrome carries state with fills, not colour.
  const tint = active ? systemColors.label : systemColors.secondaryLabel;
  const handlePress = useCallback(() => onPress(destination), [onPress, destination]);
  const handleHoverIn = useCallback(() => setIsHovered(true), []);
  const handleHoverOut = useCallback(() => setIsHovered(false), []);
  const handleFocus = useCallback(() => setIsFocused(true), []);
  const handleBlur = useCallback(() => setIsFocused(false), []);
  const tasks = useHomeTabStatus(destination.label, destination.segment === 'home');
  const renderGlyph = useCallback(
    (size: number) => <Icon name={destination.icon} size={size} color={tint} />,
    [destination.icon, tint],
  );

  return (
    <PressableSurface
      onPress={handlePress}
      onHoverIn={handleHoverIn}
      onHoverOut={handleHoverOut}
      onFocus={handleFocus}
      onBlur={handleBlur}
      feedback="scale"
      accessibilityRole="tab"
      accessibilityState={{ selected: focused }}
      accessibilityLabel={tasks.spoken ?? destination.label}
      // Locale-independent handle for the App Store screenshot flow
      // (.maestro/app-store-ipad.yaml): it taps `id: ipad-sidebar-<segment>` and
      // then waits for `selected: true` as proof the navigation took effect.
      testID={`ipad-sidebar-${destination.segment}`}
      style={styles.item}
    >
      <View style={[styles.iconPill, active ? { backgroundColor: systemColors.fill } : null]}>
        <HomeTabGlyph indicator={tasks.indicator} size={SIDEBAR_NAV_ICON_SIZE} renderIcon={renderGlyph} />
      </View>
      <Text variant="caption2" color={tint} numberOfLines={2} style={styles.label}>
        {destination.label}
      </Text>
    </PressableSurface>
  );
});

function IpadSidebarComponent({ showWallCell = true }: { showWallCell?: boolean }) {
  const { t } = useTranslation('common');
  const { t: tSession } = useTranslation('session');
  const { t: tPlaylists } = useTranslation('playlists');
  const router = useRouter();
  const segments = useSegmentsInSight();
  const { systemColors } = useTheme();

  // Default to the cold-start tab so the rail always shows a selection on first
  // paint. `tabsActiveSegment` reads the focused tab without indexing the
  // route-typed tuple directly (see route-segments.ts).
  const activeSegment = tabsActiveSegment(segments) ?? 'home';

  // Primary destinations sit at the top; the account row pins to the bottom (HIG
  // sidebar convention). Labels reuse the same i18n keys as the tab bars.
  const primary = useMemo<SidebarDestination[]>(
    () => [
      { segment: 'home', href: '/home', icon: 'home', label: t('mobile.nav.home') },
      { segment: 'record', href: '/record', icon: 'record', label: tSession('mobile.session.recordTab') },
      { segment: 'discover', href: '/discover', icon: 'discover', label: tPlaylists('bottomTabBar.discover') },
      // Climbs is the last primary row, as it is the rightmost phone tab.
      { segment: 'climbs', href: '/climbs', icon: 'search', label: t('mobile.nav.climbs') },
    ],
    [t, tSession, tPlaylists],
  );
  const account = useMemo<SidebarDestination>(
    () => ({ segment: 'profile', href: '/profile', icon: 'profile', label: t('mobile.nav.profile') }),
    [t],
  );

  const handleNavigate = useCallback(
    (destination: SidebarDestination) => {
      // Always acknowledge the tap with a haptic so the active row is never a dead
      // control. `router.navigate` to a tab already in the stack pops it back to
      // the tab root (the iPhone tab-bar active-tap convention); a fresh tab just
      // switches. Scroll-to-top on re-tap is a future refinement.
      hapticSelection();
      router.navigate(destination.href);
    },
    [router],
  );

  return (
    <View
      style={[
        styles.rail,
        {
          width: SIDEBAR_WIDTH,
          borderRightColor: systemColors.separator,
        },
      ]}
    >
      {/* Glass fill behind the rail; nav items render as siblings on top, so the
          fill stays flat — Android orders siblings by Z and the Material branch's
          default `shadows.sm` cast (elevation 2) would raise it over them (#4209). */}
      <GlassSurface
        style={StyleSheet.absoluteFill}
        fallbackColor={systemColors.secondaryBackground}
        level="level0"
        pointerEvents="none"
      />
      <SidebarDestinations
        primary={primary}
        account={account}
        activeSegment={activeSegment}
        onPress={handleNavigate}
        Row={SidebarItem}
        wallCell={showWallCell ? <SidebarWallCell /> : null}
      />
    </View>
  );
}

export const IpadSidebar = memo(IpadSidebarComponent);

const styles = StyleSheet.create({
  rail: {
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  item: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing[2],
    gap: 4,
    width: '100%',
  },
  iconPill: {
    width: SIDEBAR_NAV_PILL_WIDTH,
    height: SIDEBAR_NAV_PILL_HEIGHT,
    borderRadius: borderRadius.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    textAlign: 'center',
    paddingHorizontal: spacing[1],
  },
});
