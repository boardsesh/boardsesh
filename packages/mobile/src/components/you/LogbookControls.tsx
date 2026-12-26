// The Logbook's controls block: the quick-filter capsule row, the inline rail
// an open Grade or Angle capsule drops below it, and the removable tokens for
// active filters whose capsule isn't pinned. In flow (someone else's profile)
// a heading sits above them; in a composed profile header the selected
// Logbook tab already names the page, and on the Logbook screen its bar does.

import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import type { LogbookPinnableChipKind } from '../../lib/logbook-pinnable-chips';
import { spacing } from '../../theme/tokens';
import { ImportEntry } from '../attempts/ImportEntry';
import { ReadableColumn } from '../ReadableColumn';
import { FilterTokenRow } from '../search/FilterTokenRow';
import { ShelfHeader } from '../ShelfHeader';
import { LogbookChipRow } from './LogbookChipRow';
import { LogbookFacetRail } from './LogbookFacetRail';
import { buildLogbookFilterTokens, logbookBoardLabel } from './logbook-capsules';
import type { LogbookBoardOption } from './use-logbook-board-options';
import type { LogbookFilterSurfaces } from './use-logbook-filter-surfaces';
import type { LogbookFilters } from './use-logbook-filters';
import type { LogbookGradeScale } from './use-logbook-grade-scale';

export type LogbookControlsProps = {
  /**
   * The Logbook heading above the capsules. Off where the page is already named
   * (a composed profile header, the Logbook screen's bar): then no heading and
   * no top inset of its own.
   */
  heading: boolean;
  gradeRecovery?: ReactNode;
  /** With the heading, the measured chrome height the controls rest below. */
  topInset: number;
  /**
   * The climb-name search lives in the navigation bar (the Logbook screen), so
   * the term is neither a token nor counted on Filters: the bar shows it.
   */
  searchInBar?: boolean;
  viewerIsOwner: boolean;
  /** The filter state and its tracked per-surface handlers (`useLogbookFilters`). */
  logbookFilters: LogbookFilters;
  /** The open rail and the openers for the sheet and setter picker (`useLogbookFilterSurfaces`). */
  surfaces: LogbookFilterSurfaces;
  pinned: readonly LogbookPinnableChipKind[];
  gradeScale: LogbookGradeScale;
  boardOptions: readonly LogbookBoardOption[];
};

export function LogbookControls({
  heading,
  gradeRecovery,
  topInset,
  searchInBar = false,
  viewerIsOwner,
  logbookFilters,
  surfaces,
  pinned,
  gradeScale,
  boardOptions,
}: LogbookControlsProps) {
  const { t, i18n } = useTranslation('you');
  const locale = i18n.language;
  const {
    filters,
    sort,
    name: searchName,
    handleCapsuleFilters,
    handleCapsuleSort,
    handleRailFilters,
    handleTokenFilters,
    handleTokenSort,
    clearName,
  } = logbookFilters;
  const { visibleRail, handleOpenFilters, handleOpenCustomDates, handleToggleRail, handleOpenSetters } = surfaces;
  const { grades, gradeStops } = gradeScale;
  const name = searchInBar ? '' : searchName;

  // Removable tokens for active filters whose capsule isn't pinned, plus the
  // name unless the bar already shows it, so a filtered list always says why.
  const filterTokens = useMemo(
    () =>
      buildLogbookFilterTokens(
        {
          pinned,
          filters,
          sort,
          name,
          viewerIsOwner,
          gradeStops,
          boardOptions,
          locale,
          onChangeFilters: handleTokenFilters,
          onChangeSort: handleTokenSort,
          onClearName: clearName,
        },
        t,
      ),
    [
      pinned,
      filters,
      sort,
      name,
      viewerIsOwner,
      gradeStops,
      boardOptions,
      locale,
      handleTokenFilters,
      handleTokenSort,
      clearName,
      t,
    ],
  );

  return (
    <ReadableColumn>
      <View style={[styles.controls, { paddingTop: heading ? topInset : 0 }]}>
        {gradeRecovery}
        {/* In a composed profile header the selected Logbook tab already names
            the page, and on the Logbook screen the bar does. In flow (someone
            else's profile) the heading stays, and its scope line names the
            board when one is picked. */}
        {heading ? (
          <View style={styles.heading}>
            <ShelfHeader
              title={t('tabs.logbook')}
              caption={logbookBoardLabel(filters, boardOptions, t) ?? t('mobile.filter.allBoards')}
            />
          </View>
        ) : null}
        <LogbookChipRow
          pinned={pinned}
          filters={filters}
          sort={sort}
          name={name}
          viewerIsOwner={viewerIsOwner}
          gradeStops={gradeStops}
          boardOptions={boardOptions}
          locale={locale}
          openRail={visibleRail}
          onOpenFilters={handleOpenFilters}
          onOpenCustomDates={handleOpenCustomDates}
          onToggleRail={handleToggleRail}
          onChangeFilters={handleCapsuleFilters}
          onChangeSort={handleCapsuleSort}
          onOpenSetters={handleOpenSetters}
        />
        <LogbookFacetRail
          openRail={visibleRail}
          filters={filters}
          grades={grades}
          onUpdateFilters={handleRailFilters}
        />
        <FilterTokenRow tokens={filterTokens} />
        {viewerIsOwner ? <ImportEntry /> : null}
      </View>
    </ReadableColumn>
  );
}

const styles = StyleSheet.create({
  // The capsule row and the rails pad their own 16pt gutter and scroll out to
  // the column's edge, so the block itself has no side padding.
  controls: {
    paddingBottom: spacing[1],
  },
  heading: {
    paddingTop: spacing[2],
    paddingBottom: spacing[1],
  },
});
