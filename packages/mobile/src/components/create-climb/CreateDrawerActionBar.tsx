import { PressableSurface } from '../PressableSurface';
import { memo, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Platform, View, StyleSheet, useWindowDimensions } from 'react-native';
import { textFontScale } from '../../theme/dynamic-type';
import type { BoardName } from '@boardsesh/shared-schema';
import { useTranslation } from 'react-i18next';
import { Text } from '../Text';
import { Icon } from '../Icon';
import { ActionButton, drawerActionBarStyles } from '../drawer-action-bar/DrawerActionBar';
import { useTheme } from '../../providers/theme-provider';
import { hapticSelection } from '../../lib/haptics';
import { useHoldColorOverrides } from '../../lib/hold-color-overrides';
import { spacing, borderRadius } from '../../theme/tokens';
import { brushRoleColor, getPaintRoles, useBrushRoleLabels, type BrushRole } from './brush-roles';
import { statusRowStyles } from './CreateDraftStatusRow';
import { useRateLimitedAnnouncer } from './use-rate-limited-announcer';

// Looked up dynamically by role below; mark each resolvable key (one per line,
// namespace-qualified) so the orphan checker keeps them.
// i18n-keep climbs.mobile.create.brush.start
// i18n-keep climbs.mobile.create.brush.hand
// i18n-keep climbs.mobile.create.brush.finish
// i18n-keep climbs.mobile.create.brush.foot

type CreateDrawerActionBarProps = {
  boardName: BoardName;
  selectedBrush: BrushRole;
  onSelectBrush: (role: BrushRole) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  /** Empty this frame's holds. Undoable; leaves name/description/storage alone. */
  onClearHolds: () => void;
  /** False with no hold on this frame: there is nothing to clear. */
  canClear?: boolean;
  /** Frame count and index are read only to announce a new frame — the buttons
   *  that CHANGE them live in the transport card under the board, and the
   *  destructive ones in the header's overflow menu. */
  frameCount: number;
  /** Monotonic count of frame deletions, so a delete can be announced without
   *  inferring it from the frame count falling — which a reset also does. */
  frameDeletions: number;
  currentFrameIndex: number;
  /**
   * Put on board (`CreateWallButton`), full width between the brush chips and
   * the tools. It took the place of the tool row's bulb and its unlabelled
   * "Put it on the wall" queue glyph.
   */
  wallButton?: ReactNode;
  /** The hold heatmap toggle; omitted → no button. */
  onToggleHeatmap?: () => void;
  heatmapActive?: boolean;
  heatmapBusy?: boolean;
  /**
   * While the heat is on, the line that explains it (legend, download offer or
   * error). One line box under the tools, so nothing below it moves.
   */
  heatmapLine?: ReactNode;
  /**
   * What the line box shows when neither of the two above has anything to say:
   * "My climbs · N" when the screen is too short to keep the My climbs row
   * under the board (a route on a small phone). The save status itself lives
   * in the top bar, under the climb's name.
   */
  line?: ReactNode;
  /**
   * Why the header's Save is held back right now, when something other than the
   * climb's own holds holds it (the remix editor's grey rings). It takes the
   * status line ahead of everything else, so a disabled Save is never mute.
   */
  saveBlockedLine?: ReactNode;
};

/**
 * The create-drawer action bar, built on the shared drawer-action-bar grammar.
 * Row 1 (where the Play Drawer's play controls sit) is the brush chips; under
 * it the full-width Put on board button (the player's wall button); then the
 * editing tools (undo, redo, clear, heat), spread evenly across the row; under
 * all of them sits the persistent draft-status line.
 *
 * Save is not here. It is the sheet's confirm, so it sits at the trailing end of
 * the header (docs/mobile/mobile-sheets-vs-routes.md, "Where actions go").
 *
 * The wall lives in one labelled button, not two glyphs: the tool row's bulb
 * and the unlabelled "Put it on the wall" queue glyph both went into Put on
 * board, which says what a tap does.
 *
 * Frame editing is NOT here. Duplicate and Delete frame moved to the route slot
 * under the board, which labels them in words — an unlabelled `copy` glyph
 * fourth inside a horizontal scroller is what made routes undiscoverable twice
 * over (#4761 QA). That also empties the crowding this row was fighting.
 */
export const CreateDrawerActionBar = memo(function CreateDrawerActionBar({
  boardName,
  selectedBrush,
  onSelectBrush,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onClearHolds,
  canClear = true,
  frameCount,
  frameDeletions,
  currentFrameIndex,
  wallButton = null,
  onToggleHeatmap,
  heatmapActive = false,
  heatmapBusy = false,
  heatmapLine = null,
  saveBlockedLine = null,
  line = null,
}: CreateDrawerActionBarProps) {
  const { t } = useTranslation('climbs');
  const { systemColors, brandColors: schemeBrandColors, selection, radii } = useTheme();
  const { fontScale } = useWindowDimensions();
  const brushMinWidth =
    fontScale > 1.3
      ? Math.max(spacing[4] * 5, spacing[12] * textFontScale('caption1', fontScale, Platform.OS))
      : spacing[12];
  const roleLabels = useBrushRoleLabels();
  const { overrides: holdColorOverrides } = useHoldColorOverrides();
  // One voice for this whole surface, so a status transition and a frame
  // announcement can't talk over each other.
  const announce = useRateLimitedAnnouncer();

  // Adding and removing a frame are both undoable, so they need feedback rather
  // than a confirm: the only other sign the strip changed is a chip appearing or
  // vanishing, which a screen reader never sees. Both controls live in the route
  // slot, so add keys on the COUNT GOING UP rather than on a press here. Frame
  // navigation moves the index, not the count, so it stays silent. Announcing
  // from this component (rather than from the slot that owns the buttons) keeps
  // ONE voice on the surface, so a frame announcement and a draft-status
  // transition still can't talk over each other.
  const previousFrameCountRef = useRef(frameCount);
  useEffect(() => {
    const gainedAFrame = frameCount > previousFrameCountRef.current;
    previousFrameCountRef.current = frameCount;
    if (!gainedAFrame) {
      return;
    }
    announce(t('mobile.create.frames.counter', { index: currentFrameIndex + 1, total: frameCount }));
  }, [frameCount, currentFrameIndex, announce, t]);

  // A delete gets its own line rather than the plain counter: after it, focus is
  // gone and the strip has reshuffled under the reader, so "3 of 4" alone would
  // not say anything was removed. It carries no ordinal — the index this
  // component sees has already been clamped past the frame that went, so naming
  // one here would name the wrong frame.
  //
  // Keyed on a counter the delete path bumps, NOT on the count falling: "Start a
  // new climb" and "Clear holds" both RESET to one empty frame, and undoing an
  // add walks the count back. All three would have announced a delete.
  const previousFrameDeletionsRef = useRef(frameDeletions);
  useEffect(() => {
    if (frameDeletions === previousFrameDeletionsRef.current) {
      return;
    }
    previousFrameDeletionsRef.current = frameDeletions;
    announce(t('mobile.create.playback.frameDeleted', { total: frameCount }));
  }, [frameDeletions, frameCount, announce, t]);

  const paintRoles = useMemo(() => getPaintRoles(boardName), [boardName]);
  const roleChips = useMemo(
    () =>
      paintRoles.map((role) => ({
        role,
        label: roleLabels[role],
        color: brushRoleColor(boardName, role, holdColorOverrides),
      })),
    [boardName, holdColorOverrides, paintRoles, roleLabels],
  );

  const handleSelect = (role: BrushRole) => {
    hapticSelection();
    onSelectBrush(role);
  };

  const statusLineTestId = () => {
    if (saveBlockedLine) {
      return 'create-save-blocked-line';
    }
    if (heatmapLine) {
      return 'create-heatmap-line';
    }
    return line ? 'create-editor-line' : 'create-draft-status-row';
  };
  const resolveAccessibilityValueText = () => {
    if (heatmapActive) {
      if (selectedBrush === 'OFF') {
        return t('mobile.create.brush.erase');
      }
      return roleLabels[selectedBrush];
    }
    return undefined;
  };
  return (
    <View style={[drawerActionBarStyles.container, { borderTopColor: systemColors.separator }]}>
      <View style={styles.brushRow}>
        {roleChips.map(({ role, label, color }) => {
          const selected = selectedBrush === role;
          return (
            <PressableSurface
              key={role}
              onPress={() => handleSelect(role)}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{ selected }}
              style={[
                styles.chip,
                { minWidth: brushMinWidth },
                { backgroundColor: selected ? selection.fill : systemColors.tertiaryFill, borderRadius: radii.button },
                selected && { borderColor: selection.checkmark },
              ]}
            >
              <View style={styles.marker} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <View style={[styles.swatch, { backgroundColor: color }]} />
                {selected ? (
                  <View style={styles.selectionMark}>
                    <Icon name="check.small" size={10} color={selection.checkmark} maxFontSizeMultiplier={1} />
                  </View>
                ) : null}
              </View>
              <Text emphasized variant="caption1" style={styles.brushLabel}>
                {label}
              </Text>
            </PressableSurface>
          );
        })}
        <PressableSurface
          onPress={() => handleSelect('OFF')}
          accessibilityRole="button"
          accessibilityLabel={t('mobile.create.brush.erase')}
          accessibilityState={{ selected: selectedBrush === 'OFF' }}
          style={[
            styles.chip,
            { minWidth: brushMinWidth },
            {
              backgroundColor: selectedBrush === 'OFF' ? selection.fill : systemColors.tertiaryFill,
              borderRadius: radii.button,
            },
            selectedBrush === 'OFF' && { borderColor: selection.checkmark },
          ]}
        >
          <View style={styles.marker} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Icon maxFontSizeMultiplier={1} name="eraser" size={16} color={systemColors.label} />
            {selectedBrush === 'OFF' ? (
              <View style={styles.selectionMark}>
                <Icon name="check.small" size={10} color={selection.checkmark} maxFontSizeMultiplier={1} />
              </View>
            ) : null}
          </View>
          <Text emphasized variant="caption1" style={styles.brushLabel}>
            {t('mobile.create.brush.erase')}
          </Text>
        </PressableSurface>
      </View>

      {wallButton}

      <View style={[drawerActionBarStyles.rowSecondary, styles.toolRow]} testID="create-tool-row">
        <ActionButton
          size="sm"
          iconName="undo"
          onPress={onUndo}
          disabled={!canUndo}
          accessibilityLabel={t('mobile.create.actions.undo')}
        />
        <ActionButton
          size="sm"
          iconName="redo"
          onPress={onRedo}
          disabled={!canRedo}
          accessibilityLabel={t('mobile.create.actions.redo')}
        />
        {/* Keeps the trash can: now that it empties holds and nothing else, the
            glyph is honest. An eraser would collide with the Erase BRUSH chip
            59dp above — one glyph meaning both a mode and a command. */}
        <ActionButton
          size="sm"
          iconName="delete"
          onPress={onClearHolds}
          disabled={!canClear}
          accessibilityLabel={t('mobile.create.actions.clear')}
        />
        {/* Where the climbs on this board already go, drawn on the holds not
            yet painted. */}
        {onToggleHeatmap ? (
          <ActionButton
            size="sm"
            iconName={heatmapActive ? 'flame.fill' : 'flame'}
            onPress={onToggleHeatmap}
            active={heatmapActive}
            activeColor={schemeBrandColors.primary}
            busy={heatmapActive && heatmapBusy}
            checked={heatmapActive}
            accessibilityLabel={t('mobile.heatmap.toggle')}
            // The heat follows the brush, so the brush is what it is showing.
            accessibilityValueText={resolveAccessibilityValueText()}
          />
        ) : null}
      </View>

      {/* Always rendered, even with nothing to say: the line box keeps its
          height so the board above never resizes as lines come and go. */}
      <View style={statusRowStyles.row} testID={statusLineTestId()}>
        {saveBlockedLine ?? heatmapLine ?? line}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  brushRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    flexWrap: 'wrap',
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
    gap: spacing[2],
  },
  chip: {
    flex: 1,
    minWidth: spacing[12],
    minHeight: spacing[12],
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[1],
    paddingVertical: spacing[2],
    paddingHorizontal: spacing[1],
    borderRadius: borderRadius.md,
    borderColor: 'transparent',
    borderWidth: 2,
  },
  marker: { width: 32, height: spacing[4], alignItems: 'center', justifyContent: 'center' },
  selectionMark: { position: 'absolute', end: -spacing[1], top: 0 },
  brushLabel: { textAlign: 'center' },
  swatch: { width: spacing[4], height: spacing[4], borderRadius: borderRadius.full },
  // Four tools spread across the width. `gap: 0` overrides rowSecondary's 8dp
  // and space-between does the spacing instead. The status row carries the bar's
  // bottom padding, so the line sits 4dp under the tools rather than a full gap
  // below them.
  toolRow: {
    gap: 0,
    justifyContent: 'space-between',
    paddingBottom: spacing[1],
  },
});
