import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  isDefaultPlayDrawerLayout,
  usePlayDrawerSectionsPreference,
  type PlayDrawerSectionId,
} from '../../lib/play-drawer-sections-preference';
import type { SectionMoveDirection } from '../../lib/section-layout';
import { hapticSelection } from '../../lib/haptics';
import { useActiveBoardIsMoonboard } from '../../hooks/use-active-board-is-moonboard';
import type { MoreSection } from '../MoreForm.types';
import type { SectionLayoutRowModel } from '../section-layout/SectionLayoutList';

export type PlayDrawerSectionControl = SectionLayoutRowModel<PlayDrawerSectionId>;

/**
 * Shared order, labels and actions for Settings and the drawer's sheet.
 * `listsActiveHolds` overrides when the MoonBoard-only Active holds switch is
 * listed; by default it is listed while the active board is a MoonBoard.
 */
export function usePlayDrawerSectionControls({ listsActiveHolds }: { listsActiveHolds?: boolean } = {}) {
  const { t } = useTranslation('common');
  const { sections, order, ready, setSection, setAll, move, restoreDefaults } = usePlayDrawerSectionsPreference();
  // Active holds is MoonBoard only: its switch is listed only while the active
  // board is one, the same gate as the MoonBoard grid labels in Board look,
  // unless the caller knows better (View options on a MoonBoard climb).
  const activeIsMoonboard = useActiveBoardIsMoonboard();
  const showsActiveHolds = listsActiveHolds ?? activeIsMoonboard;
  const sheetTitle = t('mobile.settings.climbDrawer.sheetTitle');
  const description = t('mobile.settings.climbDrawer.description');
  // "Below the climb": the sheet's group heading and the Settings section's
  // title, so both name the same place.
  const groupTitle = t('mobile.settings.climbDrawer.groupTitle');
  // Settings says where else this lives, and where the order changes: the
  // climb's ⋯ menu, under View options.
  const settingsFooter = t('mobile.settings.climbDrawer.settingsFooter');
  const footer = t('mobile.settings.climbDrawer.footer');
  const loadingLabel = t('mobile.settings.climbDrawer.loading');
  const hideAllLabel = t('mobile.settings.climbDrawer.hideAll');
  const showAllLabel = t('mobile.settings.climbDrawer.showAll');
  const restoreDefaultsLabel = t('mobile.settings.climbDrawer.restoreDefaults');
  const activeHoldsLabel = t('mobile.settings.climbDrawer.sections.activeHolds');
  const logbookLabel = t('mobile.settings.climbDrawer.sections.logbook');
  const climberLogsLabel = t('mobile.settings.climbDrawer.sections.climberLogs');
  const setterNotesLabel = t('mobile.settings.climbDrawer.sections.setterNotes');
  const betaVideosLabel = t('mobile.settings.climbDrawer.sections.betaVideos');
  const boardseshGradeLabel = t('mobile.settings.climbDrawer.sections.boardseshGrade');
  const communityLabel = t('mobile.settings.climbDrawer.sections.community');
  const similarClimbsLabel = t('mobile.settings.climbDrawer.sections.similarClimbs');
  const controls = useMemo<PlayDrawerSectionControl[]>(() => {
    const labels: Record<PlayDrawerSectionId, string> = {
      activeHolds: activeHoldsLabel,
      logbook: logbookLabel,
      climberLogs: climberLogsLabel,
      setterNotes: setterNotesLabel,
      betaVideos: betaVideosLabel,
      boardseshGrade: boardseshGradeLabel,
      community: communityLabel,
      similarClimbs: similarClimbsLabel,
    };
    return order
      .filter((id) => showsActiveHolds || id !== 'activeHolds')
      .map((id) => ({ id, label: labels[id], visible: sections[id], movable: true }));
  }, [
    sections,
    order,
    showsActiveHolds,
    activeHoldsLabel,
    logbookLabel,
    climberLogsLabel,
    setterNotesLabel,
    betaVideosLabel,
    boardseshGradeLabel,
    communityLabel,
    similarClimbsLabel,
  ]);
  const onSectionChange = useCallback(
    (sectionId: PlayDrawerSectionId, enabled: boolean) => {
      if (!ready) {
        return;
      }
      setSection(sectionId, enabled);
    },
    [ready, setSection],
  );
  const onMove = useCallback(
    (sectionId: PlayDrawerSectionId, direction: SectionMoveDirection): boolean => {
      if (!ready) {
        return false;
      }
      // Steps past a section this screen does not list, so each arrow moves
      // the row one place among the rows on screen.
      const listedIds = new Set(controls.map((control) => control.id));
      const start = order.indexOf(sectionId);
      let moved = false;
      for (let step = 1; start + step * direction >= 0 && start + step * direction < order.length; step += 1) {
        // Only an explicit false is a refusal, as for SectionLayoutList's onMove.
        if (move(sectionId, direction) === false) {
          break;
        }
        moved = true;
        const passed = order[start + step * direction];
        if (passed === undefined || listedIds.has(passed)) {
          break;
        }
      }
      return moved;
    },
    [ready, move, controls, order],
  );
  const canShowAll = ready && controls.some((control) => !control.visible);
  const canHideAll = ready && controls.some((control) => control.visible);
  const canRestoreDefaults = ready && !isDefaultPlayDrawerLayout({ sections, order });
  const hideAll = useCallback(() => {
    if (!canHideAll) {
      return;
    }
    hapticSelection();
    setAll(
      false,
      controls.map((control) => control.id),
    );
  }, [canHideAll, setAll, controls]);
  const showAll = useCallback(() => {
    if (!canShowAll) {
      return;
    }
    hapticSelection();
    // Only the listed switches: Show all on a Kilter must not switch on the
    // MoonBoard-only Active holds behind the climber's back.
    setAll(
      true,
      controls.map((control) => control.id),
    );
  }, [canShowAll, setAll, controls]);
  const handleRestoreDefaults = useCallback(() => {
    if (!canRestoreDefaults) {
      return;
    }
    hapticSelection();
    restoreDefaults();
  }, [canRestoreDefaults, restoreDefaults]);
  const settingsSection = useMemo<MoreSection>(
    () => ({
      key: 'climbDrawer',
      title: groupTitle,
      footer: settingsFooter,
      // MoreForm's native toggle model has no disabled state; withhold actions
      // until storage settles so loading cannot overwrite a saved choice.
      rows: ready
        ? [
            ...controls.map((control) => ({
              kind: 'toggle' as const,
              key: control.id,
              label: control.label,
              value: control.visible,
              onValueChange: (enabled: boolean) => {
                hapticSelection();
                onSectionChange(control.id, enabled);
              },
            })),
            { kind: 'button', key: 'hideAll', label: hideAllLabel, onPress: hideAll },
            { kind: 'button', key: 'showAll', label: showAllLabel, onPress: showAll },
            {
              kind: 'button',
              key: 'restoreDefaults',
              label: restoreDefaultsLabel,
              disabled: !canRestoreDefaults,
              onPress: handleRestoreDefaults,
            },
          ]
        : [{ kind: 'info', key: 'loading', label: loadingLabel, body: '' }],
    }),
    [
      groupTitle,
      settingsFooter,
      ready,
      controls,
      onSectionChange,
      hideAllLabel,
      showAllLabel,
      hideAll,
      showAll,
      restoreDefaultsLabel,
      canRestoreDefaults,
      handleRestoreDefaults,
      loadingLabel,
    ],
  );
  return {
    sheetTitle,
    description,
    groupTitle,
    footer,
    ready,
    controls,
    onSectionChange,
    onMove,
    hideAllLabel,
    showAllLabel,
    restoreDefaultsLabel,
    hideAll,
    showAll,
    restoreDefaults: handleRestoreDefaults,
    canShowAll,
    canHideAll,
    canRestoreDefaults,
    settingsSection,
  };
}
