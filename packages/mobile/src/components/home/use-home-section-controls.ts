import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  HOME_SECTIONS,
  focusedHomeLayout,
  homeSectionsStore,
  isDefaultHomeLayout,
  isFocusedHomeLayout,
  isHomeSectionBuilt,
  useHomeSectionLayout,
  type HomeCustomizeRowId,
  type HomeNoticeRowId,
  type HomeSectionId,
} from '../../lib/home-sections';
import {
  isPinnedSection,
  withSectionMovedPastListed,
  type SectionLayout,
  type SectionMoveDirection,
} from '../../lib/section-layout';
import { hapticSelection } from '../../lib/haptics';
import { trackSettingChanged } from '../../lib/settings-analytics';
import { useLogbookImportOnboardingEnabled } from '../../lib/logbook-import/logbook-import-flag';
import { useProfileSummaryEnabled } from '../../providers/feature-flags-provider';
import { useSetting } from '../../settings';
import type { SectionLayoutRowModel } from '../section-layout/SectionLayoutList';

// Every Home edit reports `Setting Changed` under this page, from the Customize
// sheet and from Settings › Home alike. Values are section ids or preset
// names, never labels.
const ANALYTICS_PAGE = 'homeScreen';

/** Home's notices have a switch and no place to move to. */
function isNoticeRow(rowId: HomeCustomizeRowId): rowId is HomeNoticeRowId {
  return rowId === 'logbookImport' || rowId === 'yearRecap';
}

/** The layout with a section one row up or down in the list, over the rows it leaves out. The same one when it can't move. */
function moved(
  layout: SectionLayout<HomeSectionId>,
  sectionId: HomeSectionId,
  direction: SectionMoveDirection,
): SectionLayout<HomeSectionId> {
  return withSectionMovedPastListed(HOME_SECTIONS, layout, sectionId, direction, isHomeSectionBuilt);
}

/** Labels, rows and actions shared by the Customize Home sheet and Settings › Home. */
export function useHomeSectionControls() {
  const { t } = useTranslation('common');
  const layout = useHomeSectionLayout();
  const logbookImportOffered = useLogbookImportOnboardingEnabled();
  const [logbookImportShown, setLogbookImportShown] = useSetting('homeLogbookImportCardShown');
  const logbookImportLabel = t('mobile.settings.homeSections.sections.logbookImport');
  const logbookImportDescription = t('mobile.settings.homeSections.descriptions.logbookImport');
  const yearRecapOffered = useProfileSummaryEnabled();
  const [yearRecapShown, setYearRecapShown] = useSetting('homeYearRecapCardShown');
  const yearRecapLabel = t('mobile.settings.homeSections.sections.yearRecap');
  const yearRecapDescription = t('mobile.settings.homeSections.descriptions.yearRecap');
  const customizeLabel = t('mobile.settings.homeSections.customize');
  const description = t('mobile.settings.homeSections.description');
  const footer = t('mobile.settings.homeSections.footer');
  const showAllLabel = t('mobile.settings.homeSections.showAll');
  const focusedLabel = t('mobile.settings.homeSections.focused');
  const restoreDefaultsLabel = t('mobile.settings.homeSections.restoreDefaults');
  const weekLabel = t('mobile.settings.homeSections.sections.week');
  const jumpBackInLabel = t('mobile.settings.homeSections.sections.jumpBackIn');
  const sessionLabel = t('mobile.settings.homeSections.sections.session');
  const projectsLabel = t('mobile.settings.homeSections.sections.projects');
  const climbLaterLabel = t('climbLater.title');
  const newBenchmarksLabel = t('mobile.settings.homeSections.sections.newBenchmarks');
  const playlistsLabel = t('mobile.settings.homeSections.sections.playlists');
  const ringsLabel = t('mobile.settings.homeSections.sections.rings');
  const projectBetaLabel = t('mobile.settings.homeSections.sections.projectBeta');
  const boardWeekLabel = t('mobile.settings.homeSections.sections.boardWeek');
  const gymLabel = t('mobile.settings.homeSections.sections.gym');
  const betaLabel = t('mobile.settings.homeSections.sections.beta');
  const feedLabel = t('mobile.settings.homeSections.sections.feed');
  const weekDescription = t('mobile.settings.homeSections.descriptions.week');
  const jumpBackInDescription = t('mobile.settings.homeSections.descriptions.jumpBackIn');
  const sessionDescription = t('mobile.settings.homeSections.descriptions.session');
  const projectsDescription = t('mobile.settings.homeSections.descriptions.projects');
  const climbLaterDescription = t('mobile.settings.homeSections.descriptions.climbLater');
  const newBenchmarksDescription = t('mobile.settings.homeSections.descriptions.newBenchmarks');
  const playlistsDescription = t('mobile.settings.homeSections.descriptions.playlists');
  const ringsDescription = t('mobile.settings.homeSections.descriptions.rings');
  const projectBetaDescription = t('mobile.settings.homeSections.descriptions.projectBeta');
  const boardWeekDescription = t('mobile.settings.homeSections.descriptions.boardWeek');
  const gymDescription = t('mobile.settings.homeSections.descriptions.gym');
  const betaDescription = t('mobile.settings.homeSections.descriptions.beta');
  const feedDescription = t('mobile.settings.homeSections.descriptions.feed');

  const rows = useMemo<SectionLayoutRowModel<HomeCustomizeRowId>[]>(() => {
    const labels: Record<HomeSectionId, string> = {
      week: weekLabel,
      jumpBackIn: jumpBackInLabel,
      session: sessionLabel,
      projects: projectsLabel,
      climbLater: climbLaterLabel,
      newBenchmarks: newBenchmarksLabel,
      playlists: playlistsLabel,
      rings: ringsLabel,
      projectBeta: projectBetaLabel,
      boardWeek: boardWeekLabel,
      gym: gymLabel,
      beta: betaLabel,
      feed: feedLabel,
    };
    const descriptions: Record<HomeSectionId, string> = {
      week: weekDescription,
      jumpBackIn: jumpBackInDescription,
      session: sessionDescription,
      projects: projectsDescription,
      climbLater: climbLaterDescription,
      newBenchmarks: newBenchmarksDescription,
      playlists: playlistsDescription,
      rings: ringsDescription,
      projectBeta: projectBetaDescription,
      boardWeek: boardWeekDescription,
      gym: gymDescription,
      beta: betaDescription,
      feed: feedDescription,
    };
    // The feed keeps its place at the bottom: a switch and no arrows, in its own group.
    // Jump back in is always shown, so it has arrows and no switch.
    const sectionRows: SectionLayoutRowModel<HomeCustomizeRowId>[] = layout.order
      .filter(isHomeSectionBuilt)
      .map((id) => ({
        id,
        label: labels[id],
        description: descriptions[id],
        visible: layout.visible[id],
        movable: id !== HOME_SECTIONS.lockedLast,
        switchable: !isPinnedSection(HOME_SECTIONS, id),
        canMoveUp: moved(layout, id, -1) !== layout,
        canMoveDown: moved(layout, id, 1) !== layout,
      }));
    // The notices first, where they draw on Home, in the order they win its one slot.
    const noticeRows: SectionLayoutRowModel<HomeCustomizeRowId>[] = [];
    if (logbookImportOffered) {
      noticeRows.push({
        id: 'logbookImport',
        label: logbookImportLabel,
        description: logbookImportDescription,
        visible: logbookImportShown,
        movable: false,
      });
    }
    if (yearRecapOffered) {
      noticeRows.push({
        id: 'yearRecap',
        label: yearRecapLabel,
        description: yearRecapDescription,
        visible: yearRecapShown,
        movable: false,
      });
    }
    return [...noticeRows, ...sectionRows];
  }, [
    layout,
    logbookImportOffered,
    logbookImportShown,
    logbookImportLabel,
    logbookImportDescription,
    yearRecapOffered,
    yearRecapShown,
    yearRecapLabel,
    yearRecapDescription,
    weekLabel,
    jumpBackInLabel,
    sessionLabel,
    projectsLabel,
    climbLaterLabel,
    newBenchmarksLabel,
    playlistsLabel,
    ringsLabel,
    projectBetaLabel,
    boardWeekLabel,
    gymLabel,
    betaLabel,
    feedLabel,
    weekDescription,
    jumpBackInDescription,
    sessionDescription,
    projectsDescription,
    climbLaterDescription,
    newBenchmarksDescription,
    playlistsDescription,
    ringsDescription,
    projectBetaDescription,
    boardWeekDescription,
    gymDescription,
    betaDescription,
    feedDescription,
  ]);

  const onVisibleChange = useCallback(
    (rowId: HomeCustomizeRowId, visible: boolean) => {
      trackSettingChanged(ANALYTICS_PAGE, rowId, visible);
      if (rowId === 'logbookImport') {
        setLogbookImportShown(visible);
      } else if (rowId === 'yearRecap') {
        setYearRecapShown(visible);
      } else {
        homeSectionsStore.setVisible(rowId, visible);
      }
    },
    [setLogbookImportShown, setYearRecapShown],
  );
  // False when the section cannot go that way, so the list neither buzzes nor
  // announces a move that did not happen.
  const onMove = useCallback((sectionId: HomeCustomizeRowId, direction: SectionMoveDirection): boolean => {
    if (isNoticeRow(sectionId)) {
      return false;
    }
    const current = homeSectionsStore.getLayout();
    const { order } = moved(current, sectionId, direction);
    if (order === current.order) {
      return false;
    }
    trackSettingChanged(ANALYTICS_PAGE, direction === -1 ? 'moveUp' : 'moveDown', sectionId);
    homeSectionsStore.setOrder(order);
    return true;
  }, []);

  const canShowAll = rows.some((row) => !row.visible);
  const canApplyFocused = !isFocusedHomeLayout(layout);
  // A notice's switch is on by default, so a hidden notice is a change to restore.
  const logbookImportHidden = logbookImportOffered && !logbookImportShown;
  const yearRecapHidden = yearRecapOffered && !yearRecapShown;
  const canRestoreDefaults = !isDefaultHomeLayout(layout) || logbookImportHidden || yearRecapHidden;
  const showHiddenNotices = useCallback(() => {
    if (logbookImportHidden) {
      setLogbookImportShown(true);
    }
    if (yearRecapHidden) {
      setYearRecapShown(true);
    }
  }, [logbookImportHidden, setLogbookImportShown, yearRecapHidden, setYearRecapShown]);
  const showAll = useCallback(() => {
    if (!canShowAll) {
      return;
    }
    hapticSelection();
    trackSettingChanged(ANALYTICS_PAGE, 'preset', 'showAll');
    homeSectionsStore.setAllVisible(true);
    showHiddenNotices();
  }, [canShowAll, showHiddenNotices]);
  const applyFocused = useCallback(() => {
    if (!canApplyFocused) {
      return;
    }
    hapticSelection();
    trackSettingChanged(ANALYTICS_PAGE, 'preset', 'focused');
    homeSectionsStore.apply(focusedHomeLayout(homeSectionsStore.getLayout()));
  }, [canApplyFocused]);
  const restoreDefaults = useCallback(() => {
    if (!canRestoreDefaults) {
      return;
    }
    hapticSelection();
    trackSettingChanged(ANALYTICS_PAGE, 'preset', 'default');
    homeSectionsStore.restoreDefaults();
    showHiddenNotices();
  }, [canRestoreDefaults, showHiddenNotices]);

  return {
    customizeLabel,
    description,
    footer,
    rows,
    onVisibleChange,
    onMove,
    showAllLabel,
    focusedLabel,
    restoreDefaultsLabel,
    showAll,
    applyFocused,
    restoreDefaults,
    canShowAll,
    canApplyFocused,
    canRestoreDefaults,
  };
}
