import { PressableSurface } from './PressableSurface';
import { type ReactElement, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { View, StyleSheet, type LayoutChangeEvent } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { CollapsibleSummaryStyleContext } from './collapsible-summary-style';
import { Text } from './Text';
import { Icon } from './Icon';
import { hapticSelection } from '../lib/haptics';
import { getSectionExpandedSync, setSectionExpanded, useSectionExpanded } from '../lib/section-expand-store';
import { useTheme } from '../providers/theme-provider';
import { spacing, borderRadius } from '../theme/tokens';
import { timing } from '../theme/animations';

type CollapsibleSectionProps = {
  title: string;
  /** A quiet word right after the title, open or folded: how many there are. */
  titleDetail?: string;
  defaultExpanded?: boolean;
  /**
   * When true the section header has no chevron and cannot be collapsed by
   * the user. Mirrors the web `keepExpanded` flag used for hero sections
   * (e.g. Beta Videos) where users should always see the content.
   */
  keepExpanded?: boolean;
  /**
   * One line shown next to the title while the section is collapsed (e.g. active
   * filter values). Text is drawn as a dimmed, right-aligned footnote. Anything
   * else (a row of coloured markers, say) is drawn as given in the same slot, which
   * clips it to the title's row; it brings its own colours and one-line layout.
   */
  summary?: string | ReactElement | null;
  /**
   * What a screen reader says for the summary while the section is collapsed,
   * after the title. Text summaries are not read out today; a section whose
   * line carries information (a list of holds, say) passes its words here.
   */
  summaryAccessibilityLabel?: string;
  /**
   * While collapsed with a summary, draw the summary in the title's place and
   * across the whole row, and the title only once the section is open. For a
   * section whose collapsed line says more than its name (Active holds).
   * Screen readers still hear the title first.
   */
  hideTitleWhenCollapsed?: boolean;
  /** Keep the summary beside the title while the section is open too. For a section that is open by
   *  default and whose line is the only part of it on the first screen (the player's Logbook). */
  keepSummaryWhenExpanded?: boolean;
  /** When this value changes, expanded state resets to `defaultExpanded` without remounting the tree. */
  resetKey?: number;
  /** Optional trailing action rendered in the header (e.g. an Attach button). */
  headerAction?: ReactNode;
  /** Fires with the measured height of the header row whenever layout settles. */
  onHeaderLayout?: (height: number) => void;
  /** Fires when the section expands/collapses (and once on mount). Lets a caller
   *  gate expensive content (e.g. a query) on the section being open. */
  onExpandedChange?: (expanded: boolean) => void;
  /** Fires only on a user tap that toggles the section — not on mount or a
   *  persisted-state reconciliation — with the new expanded state. Lets a host
   *  react to a deliberate expand (e.g. scroll the section into view). */
  onToggle?: (expanded: boolean) => void;
  /** When set, the section's expand state persists under this key (across climbs
   *  and app restarts) instead of resetting to `defaultExpanded` each mount.
   *  `defaultExpanded` is then only the first-ever state before the user touches
   *  the section. Omit to keep the section's state ephemeral. */
  persistKey?: string;
  /** Stays in view under the header while the section is folded, and ends the section while it is open. */
  footer?: ReactNode;
  children: ReactNode;
};

export function CollapsibleSection({
  title,
  titleDetail,
  defaultExpanded = false,
  keepExpanded = false,
  summary,
  summaryAccessibilityLabel,
  hideTitleWhenCollapsed = false,
  keepSummaryWhenExpanded = false,
  resetKey,
  headerAction,
  onHeaderLayout,
  onExpandedChange,
  onToggle,
  persistKey,
  footer,
  children,
}: CollapsibleSectionProps) {
  const { systemColors } = useTheme();
  const handleHeaderLayout = useCallback(
    (event: LayoutChangeEvent) => {
      onHeaderLayout?.(event.nativeEvent.layout.height);
    },
    [onHeaderLayout],
  );

  if (keepExpanded) {
    return (
      <View style={[styles.container, { backgroundColor: systemColors.tertiaryFill }]}>
        <View style={styles.header} onLayout={onHeaderLayout ? handleHeaderLayout : undefined}>
          <Text variant="headline" style={styles.title}>
            {title}
          </Text>
          {headerAction}
        </View>
        <View style={styles.content}>{children}</View>
        {footer}
      </View>
    );
  }

  return (
    <CollapsibleSectionInternal
      title={title}
      titleDetail={titleDetail}
      defaultExpanded={defaultExpanded}
      summary={summary}
      summaryAccessibilityLabel={summaryAccessibilityLabel}
      hideTitleWhenCollapsed={hideTitleWhenCollapsed}
      keepSummaryWhenExpanded={keepSummaryWhenExpanded}
      resetKey={resetKey}
      headerAction={headerAction}
      onHeaderLayoutEvent={onHeaderLayout ? handleHeaderLayout : undefined}
      onExpandedChange={onExpandedChange}
      onToggle={onToggle}
      persistKey={persistKey}
      footer={footer}
    >
      {children}
    </CollapsibleSectionInternal>
  );
}

function CollapsibleSectionInternal({
  title,
  titleDetail,
  defaultExpanded,
  summary,
  summaryAccessibilityLabel,
  hideTitleWhenCollapsed,
  keepSummaryWhenExpanded,
  resetKey,
  headerAction,
  onHeaderLayoutEvent,
  onExpandedChange,
  onToggle,
  persistKey,
  footer,
  children,
}: {
  title: string;
  titleDetail?: string;
  defaultExpanded: boolean;
  summary?: string | ReactElement | null;
  summaryAccessibilityLabel?: string;
  hideTitleWhenCollapsed: boolean;
  keepSummaryWhenExpanded: boolean;
  resetKey?: number;
  headerAction?: ReactNode;
  // Internal prop takes the raw LayoutChangeEvent; the public `onHeaderLayout`
  // exposes just the measured height. Distinct names so the two signatures
  // never get conflated in callers or refactors.
  onHeaderLayoutEvent?: (event: LayoutChangeEvent) => void;
  onExpandedChange?: (expanded: boolean) => void;
  onToggle?: (expanded: boolean) => void;
  persistKey?: string;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const { systemColors } = useTheme();
  const summaryStyle = useContext(CollapsibleSummaryStyleContext);
  // Seed from the persisted store synchronously when warm (no flash on the next
  // climb); fall back to `defaultExpanded` for a cold store or no persistKey.
  const initialExpanded = persistKey ? (getSectionExpandedSync(persistKey) ?? defaultExpanded) : defaultExpanded;
  const [expanded, setExpanded] = useState(initialExpanded);
  const chevronRotation = useSharedValue(initialExpanded ? 1 : 0);

  // Subscribe to the persisted value so a cold-launch async load (or an external
  // change to the same key) reconciles into local state.
  const { expanded: persistedExpanded } = useSectionExpanded(persistKey);
  useEffect(() => {
    // Keep the Reanimated side-effect out of the setState updater: StrictMode
    // double-invokes updaters in dev, which would fire withTiming twice.
    if (!persistKey || persistedExpanded === undefined || persistedExpanded === expanded) {
      return;
    }
    chevronRotation.value = withTiming(persistedExpanded ? 1 : 0, { duration: timing.normal });
    setExpanded(persistedExpanded);
  }, [persistKey, persistedExpanded, expanded, chevronRotation]);

  const isFirstReset = useRef(true);
  useEffect(() => {
    if (isFirstReset.current) {
      isFirstReset.current = false;
      return;
    }
    // A persisted section ignores resetKey — its remembered state outranks the
    // per-mount default that resetKey would otherwise restore.
    if (persistKey) {
      return;
    }
    setExpanded(defaultExpanded);
    chevronRotation.value = withTiming(defaultExpanded ? 1 : 0, { duration: timing.normal });
  }, [resetKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Report expand/collapse (and the initial state) so a caller can gate
  // expensive content — e.g. defer a drafts query until the section opens.
  useEffect(() => {
    onExpandedChange?.(expanded);
  }, [expanded, onExpandedChange]);

  const toggleExpanded = useCallback(() => {
    // Side-effects (haptic, animation, persist) stay outside setExpanded so a
    // StrictMode double-invoke of the updater can't fire them twice. `expanded`
    // is in deps, so this closure is never stale.
    const next = !expanded;
    hapticSelection();
    chevronRotation.value = withTiming(next ? 1 : 0, { duration: timing.normal });
    if (persistKey) {
      setSectionExpanded(persistKey, next);
    }
    setExpanded(next);
    // User-intent signal (distinct from onExpandedChange, which also fires on
    // mount / persisted reconciliation) — lets a host scroll a deliberate expand
    // into view.
    onToggle?.(next);
  }, [expanded, chevronRotation, persistKey, onToggle]);

  const spokenTitle = titleDetail ? `${title}, ${titleDetail}` : title;
  // A summary that draws itself may stand in for the title while collapsed.
  const summaryReplacesTitle = hideTitleWhenCollapsed && !expanded && summary != null && typeof summary !== 'string';
  const summarySlotStyle = summaryReplacesTitle ? styles.summaryRow : styles.summarySlot;

  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${chevronRotation.value * 180}deg` }],
  }));

  const renderSummary = () => {
    if ((expanded && !keepSummaryWhenExpanded) || !summary) {
      return null;
    }
    if (typeof summary === 'string') {
      if (summaryStyle) {
        return (
          <Animated.View style={[styles.summaryTextSlot, summaryStyle]}>
            <Text tone="secondary" variant="footnote" style={styles.summaryText} numberOfLines={1}>
              {summary}
            </Text>
          </Animated.View>
        );
      }
      return (
        <Text tone="secondary" variant="footnote" style={styles.summary} numberOfLines={1}>
          {summary}
        </Text>
      );
    }
    if (summaryStyle) {
      return <Animated.View style={[summarySlotStyle, summaryStyle]}>{summary}</Animated.View>;
    }
    return <View style={summarySlotStyle}>{summary}</View>;
  };
  return (
    <View style={[styles.container, { backgroundColor: systemColors.tertiaryFill }]}>
      {/* `headerAction` sits BETWEEN two toggle targets rather than inside one.
          Nesting it in the header pressable would leave its taps arbitrated by
          the responder system; as a sibling it simply owns them, so the Beta
          Videos "+" can never fold the section by accident. Visual order (title
          … action, chevron) is unchanged. */}
      <View style={styles.header} onLayout={onHeaderLayoutEvent}>
        <PressableSurface
          onPress={toggleExpanded}
          accessibilityRole="button"
          accessibilityLabel={
            !expanded && summaryAccessibilityLabel ? `${spokenTitle}. ${summaryAccessibilityLabel}` : spokenTitle
          }
          accessibilityState={{ expanded }}
          style={styles.headerPress}
        >
          {summaryReplacesTitle ? null : (
            <Text variant="headline" style={styles.title}>
              {title}
              {titleDetail ? (
                <Text variant="headline" tone="secondary" style={styles.titleDetail}>{`  ${titleDetail}`}</Text>
              ) : null}
            </Text>
          )}
          {renderSummary()}
        </PressableSurface>
        {headerAction}
        <PressableSurface
          onPress={toggleExpanded}
          // The title pressable above already announces the section and its
          // expanded state; a second identical button would just be noise.
          // Hidden from a11y means it has no accessible name, so tests reach it
          // by testID rather than by role+name.
          accessibilityElementsHidden
          importantForAccessibility="no"
          testID="collapsible-section-chevron"
          hitSlop={8}
        >
          <Animated.View style={chevronStyle}>
            <Icon name="chevron.down" size={16} color={systemColors.tertiaryLabel} />
          </Animated.View>
        </PressableSurface>
      </View>

      {/* Plain View, not a FadeIn/FadeOut Animated.View: inside a FlashList header
          the iOS entering animation settles at ~0 height and paints the body blank. */}
      {expanded && <View style={styles.content}>{children}</View>}
      {footer}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: borderRadius.lg,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
  },
  // Takes the row's spare width so the title, the summary, and the dead space
  // between them all toggle the section — only the action is carved out.
  headerPress: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  // Basis auto, never `flex: 1`: with basis 0 an overlong summary took all of
  // the row's negative free space (Yoga shrinks by factor x base size), leaving
  // the title 0 wide and wrapping "Logbook" one letter per line.
  title: {
    flexShrink: 1,
  },
  titleDetail: {
    fontWeight: '400',
  },
  // Basis 0, so the summary ellipsizes into the spare width instead of
  // squeezing the title. Right-aligned against the chevron, as before.
  summary: {
    flexGrow: 1,
    flexBasis: 0,
    flexShrink: 1,
    textAlign: 'right',
    marginStart: spacing[2],
    marginEnd: spacing[2],
  },
  // `summary`'s share of the row, for a text summary that fades: the slot takes
  // the flex, the text inside right-aligns and ellipsizes into it.
  summaryTextSlot: {
    flexGrow: 1,
    flexBasis: 0,
    flexShrink: 1,
    marginStart: spacing[2],
    marginEnd: spacing[2],
  },
  summaryText: {
    textAlign: 'right',
  },
  // The same share of the row as a text summary, for a summary that draws itself.
  summarySlot: {
    flexGrow: 1,
    flexBasis: 0,
    flexShrink: 1,
    alignItems: 'flex-end',
    overflow: 'hidden',
    marginStart: spacing[2],
    marginEnd: spacing[2],
  },
  // In the title's place: the whole row up to the chevron, from the start.
  summaryRow: {
    flexGrow: 1,
    flexBasis: 0,
    flexShrink: 1,
    alignItems: 'flex-start',
    overflow: 'hidden',
    marginEnd: spacing[2],
  },
  content: {
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[3],
  },
});
