import { PressableSurface } from '../../PressableSurface';
import { memo, useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { UserBoard } from '@boardsesh/shared-schema';
import { Text } from '../../Text';
import { Icon } from '../../Icon';
import { SegmentedControl } from '../../SegmentedControl';
import { formatHeatmapClimbCount, HeatmapLegend } from '../../board/HeatmapLegend';
import { HeatmapDownloadLine } from '../../board/HeatmapDownloadLine';
import { HEATMAP_MODES, type HeatmapMode } from '../../board/heatmap-buckets';
import { useTheme } from '../../../providers/theme-provider';
import { useGrades } from '../../../lib/graphql/hooks';
import { hasActiveClimbFilters } from '@boardsesh/climb-filters';
import { getFilterSummary } from '../../../lib/filter-summary';
import { buildGradeRailStops } from '../../../lib/grade-stops';
import { useGradeFormat } from '../../../hooks/use-grade-format';
import { DEFAULT_FILTERS } from '../../../lib/climb-filter-types';
import { useHeatmapFirstRunCaption } from '../../../lib/heatmap-first-run';
import { borderRadius, spacing } from '../../../theme/tokens';
import type { HoldFilterHeatmap } from './use-hold-filter-heatmap';
import { benchmarkFilterLabel } from '../../../lib/benchmark-term';

type HoldFilterHeatmapPanelProps = {
  heatmap: HoldFilterHeatmap;
  /** For the filter summary's grade names. */
  boardName: string;
  /**
   * The climber's active board when it is the board being filtered, else null:
   * the download offer only makes sense for the board they are standing at.
   */
  nudgeBoard: UserBoard | null;
};

/**
 * The block under the board while the heatmap is on: what the colours mean and
 * how many climbs they count, the colour mode, which climbs they count (the
 * list's filters, or the whole board) — or, for a board that is not on this
 * phone, one line offering the download.
 */
export const HoldFilterHeatmapPanel = memo(function HoldFilterHeatmapPanel({
  heatmap,
  boardName,
  nudgeBoard,
}: HoldFilterHeatmapPanelProps) {
  if (!heatmap.enabled) {
    return null;
  }
  if (heatmap.source === 'download') {
    return heatmap.isResolving ? null : (
      <View style={styles.panel}>
        <HeatmapDownloadLine board={nudgeBoard} source="hold_filter" testID="hold-heatmap-download-line" />
      </View>
    );
  }
  return <HeatmapPanelBody heatmap={heatmap} boardName={boardName} />;
});

function HeatmapPanelBody({ heatmap, boardName }: { heatmap: HoldFilterHeatmap; boardName: string }) {
  const { t, i18n } = useTranslation('climbs');
  const { systemColors, colorScheme } = useTheme();
  const { search, wholeBoard, toggleWholeBoard, mode, setMode, legend, climbCount } = heatmap;
  const showCaption = useHeatmapFirstRunCaption(heatmap.enabled);

  const modeOptions = useMemo(() => {
    return HEATMAP_MODES.map((key) => {
      const resolveLabel = () => {
        if (key === 'climbs') {
          return t('mobile.heatmap.modes.climbs');
        }
        if (key === 'startsFinishes') {
          return t('mobile.heatmap.modes.startsFinishes');
        }
        return t('mobile.heatmap.modes.grade');
      };
      return {
        key,
        label: resolveLabel(),
      };
    });
  }, [t]);
  const handleSelectMode = useCallback((next: HeatmapMode) => setMode(next), [setMode]);

  const isGrade = mode === 'grade';
  const lowLabel = isGrade ? t('mobile.heatmap.legend.easier') : t('mobile.heatmap.legend.fewClimbs');
  const highLabel = isGrade ? t('mobile.heatmap.legend.harder') : t('mobile.heatmap.legend.manyClimbs');
  const scopeLabel = climbCount === null ? null : formatHeatmapClimbCount(t, climbCount, i18n?.language);
  const resolveCaption = () => {
    if (!showCaption) {
      return null;
    }
    if (isGrade) {
      return t('mobile.heatmap.firstRun.grade');
    }
    if (mode === 'startsFinishes') {
      if (colorScheme === 'dark') {
        return t('mobile.heatmap.firstRun.startsFinishesDark');
      }
      return t('mobile.heatmap.firstRun.startsFinishesLight');
    }
    if (colorScheme === 'dark') {
      return t('mobile.heatmap.firstRun.climbsDark');
    }
    return t('mobile.heatmap.firstRun.climbsLight');
  };
  const caption = resolveCaption();

  const resolveStatus = () => {
    if (heatmap.filterUnsupported) {
      return t('mobile.heatmap.filterUnsupported');
    }
    if (heatmap.isError) {
      return t('mobile.heatmap.loadFailed');
    }
    if (heatmap.isUnavailable) {
      return t('mobile.heatmap.unavailable');
    }
    if (heatmap.isEmpty) {
      return t('mobile.heatmap.empty');
    }
    return null;
  };
  const status = resolveStatus();

  return (
    <View style={styles.panel} testID="hold-filter-heatmap-legend">
      <HeatmapLegend
        legend={legend}
        lowLabel={lowLabel}
        highLabel={highLabel}
        allEqualLabel={t('mobile.heatmap.legend.allEqual')}
        scopeLabel={scopeLabel}
        showEdgeValues
      />
      {caption ? (
        <Text variant="caption1" color={systemColors.secondaryLabel} testID="hold-filter-heatmap-caption">
          {caption}
        </Text>
      ) : null}
      <SegmentedControl
        options={modeOptions}
        selectedKey={mode}
        onSelect={handleSelectMode}
        accessibilityLabel={t('mobile.heatmap.modeLabel')}
      />
      {search ? (
        <HeatmapScopeChip search={search} boardName={boardName} wholeBoard={wholeBoard} onPress={toggleWholeBoard} />
      ) : null}
      {status ? (
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {status}
        </Text>
      ) : null}
    </View>
  );
}

function HeatmapScopeChip({
  search,
  boardName,
  wholeBoard,
  onPress,
}: {
  search: NonNullable<HoldFilterHeatmap['search']>;
  boardName: string;
  wholeBoard: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation('climbs');
  const { systemColors, brandColors } = useTheme();
  // The summary's grade names need the board's grade table (cached per board),
  // and name a grade as the list's grade row does.
  const { data: grades } = useGrades(boardName);
  const { gradeFormat } = useGradeFormat();
  const gradeStops = useMemo(
    () => buildGradeRailStops(grades ?? [], gradeFormat, boardName),
    [grades, gradeFormat, boardName],
  );
  const summary = useMemo(() => {
    // The list's own summary covers the filter sheet and the name; the board
    // filters (benchmarks, region) are named the way the list's tokens name
    // them, so a region-only search still says what it is filtering on. Hold
    // picks never reach here: the hook drops them.
    const boardParts: string[] = [];
    if (search.boardFilters.onlyBenchmarks) {
      boardParts.push(benchmarkFilterLabel(boardName, t));
    }
    if (search.boardFilters.zoneBox != null) {
      boardParts.push(t('mobile.zoneFilter.title'));
    }
    const listFiltered =
      hasActiveClimbFilters({
        ...search.filters,
        sortBy: DEFAULT_FILTERS.sortBy,
        sortOrder: DEFAULT_FILTERS.sortOrder,
      }) || search.searchText.trim().length > 0;
    const parts = listFiltered
      ? [getFilterSummary(search.filters, search.searchText, grades, t, gradeStops), ...boardParts]
      : boardParts;
    return parts.join(' · ');
  }, [search, grades, gradeStops, t, boardName]);
  const label = wholeBoard ? t('mobile.heatmap.wholeBoard') : summary;

  return (
    <PressableSurface
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !wholeBoard }}
      accessibilityHint={wholeBoard ? t('mobile.heatmap.useFiltersHint') : t('mobile.heatmap.wholeBoardHint')}
      hitSlop={8}
      style={({ pressed }) => [
        styles.chip,
        { borderColor: wholeBoard ? systemColors.separator : brandColors.primary },
        pressed && styles.pressed,
      ]}
    >
      <Icon name="filter" size={14} color={wholeBoard ? systemColors.secondaryLabel : brandColors.primary} />
      <Text
        variant="caption1"
        numberOfLines={1}
        style={styles.chipText}
        color={wholeBoard ? systemColors.secondaryLabel : brandColors.primary}
      >
        {label}
      </Text>
      <Icon name="chevron.down" size={12} color={wholeBoard ? systemColors.secondaryLabel : brandColors.primary} />
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  panel: {
    gap: spacing[2],
    paddingHorizontal: spacing[4],
    paddingTop: spacing[2],
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing[1],
    maxWidth: '100%',
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1],
    borderRadius: borderRadius.full,
    borderWidth: StyleSheet.hairlineWidth,
  },
  chipText: {
    flexShrink: 1,
  },
  pressed: {
    opacity: 0.6,
  },
});
