import { memo, useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatBoardDisplayName } from '@boardsesh/board-config';
import {
  facetCounts,
  GYM_FINDER_COPY,
  copy as copyRef,
  type AngleStateFilter,
  type FinderGym,
  type GymFinderCopyKey,
  type GymFinderFilter,
  type CopyParam,
} from '@boardsesh/gym-finder';
import type { BoardName } from '@boardsesh/shared-schema';
import { ModalSheet } from '../ModalSheet';
import { SheetTopBar } from '../SheetTopBar';
import { SwitchRow } from '../SwitchRow';
import { Text } from '../Text';
import { FilterSheetSection } from '../filter-sheet/FilterSheetSection';
import { MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { useIsBoardTypeVisible } from '../../hooks/use-board-visibility';
import type { GymFinderCopy } from '../../lib/gym-map/use-gym-finder-copy';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { GymFinderFacetRow } from './GymFinderFacetRow';
import type { GymFinderFilterActions } from './use-gym-finder-filter';

const ANGLE_LABELS: Record<AngleStateFilter, GymFinderCopyKey> = {
  adjustable: GYM_FINDER_COPY.filters.adjustable,
  fixed: GYM_FINDER_COPY.filters.fixed,
};

export type GymFinderFiltersSheetProps = {
  visible: boolean;
  onClose: () => void;
  filter: GymFinderFilter;
  actions: GymFinderFilterActions;
  /** The gyms in the settled view: every count is over these. */
  gymsInView: readonly FinderGym[];
  pinned: readonly BoardName[];
  onTogglePin: (boardType: BoardName) => void;
  copy: GymFinderCopy;
};

/**
 * Rows on an opaque grouped card, as the Climbs filters' rows sit
 * (ClimbFilterForm.ios: `secondarySystemGroupedBackground`). The sheet's glass
 * shows between the cards, never through a row: the map panel's orange badges
 * read through bare rows on the device (a08).
 */
function FiltersCard({ children, testID }: { children: ReactNode; testID?: string }) {
  const { systemColors } = useTheme();
  return (
    <View testID={testID} style={[styles.card, { backgroundColor: systemColors.secondaryGroupedBackground }]}>
      {children}
    </View>
  );
}

/**
 * Filters over the full-screen map (verdict §3): a ModalSheet, as the map is a
 * route, not a sheet. Every change applies at once; the counts are gyms in the
 * view from the shared `facetCounts`, worked out only while the sheet is open.
 */
export const GymFinderFiltersSheet = memo(function GymFinderFiltersSheet({
  visible,
  onClose,
  filter,
  actions,
  gymsInView,
  pinned,
  onTogglePin,
  copy,
}: GymFinderFiltersSheetProps) {
  const counts = useMemo(() => (visible ? facetCounts(gymsInView, filter) : null), [visible, gymsInView, filter]);
  // The board rollout rule the picker and the snapshot use: a type behind a launch flag that is off has no row.
  const isBoardTypeVisible = useIsBoardTypeVisible();
  const boardRows = useMemo(
    () => counts?.boardTypes.filter(({ boardType }) => isBoardTypeVisible(boardType)) ?? [],
    [counts, isBoardTypeVisible],
  );
  const say = (key: GymFinderCopyKey, params?: Record<string, CopyParam>) => copy.render(copyRef(key, params));
  const picked = filter.boardTypes ?? [];
  const sole = picked.length === 1 ? picked[0] : null;
  const setup = counts?.setup ?? null;

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
      scrollable
      header={
        <SheetTopBar
          title={say(GYM_FINDER_COPY.filters.title)}
          subtitle={counts ? say(GYM_FINDER_COPY.filters.subtitle, { count: counts.matched }) : undefined}
          leading={{ kind: 'close', onPress: onClose }}
          trailing={{ kind: 'forward', label: say(GYM_FINDER_COPY.filters.reset), onPress: actions.reset }}
        />
      }
    >
      {counts ? (
        <View style={styles.body} testID="gym-finder-filters">
          <FilterSheetSection title={say(GYM_FINDER_COPY.filters.board)} first>
            <FiltersCard testID="gym-finder-filters-boards">
              {boardRows.map(({ boardType, count }) => (
                <GymFinderFacetRow
                  key={boardType}
                  label={formatBoardDisplayName(boardType)}
                  count={count}
                  selected={picked.includes(boardType)}
                  value={boardType}
                  onToggle={actions.toggleBoardType}
                  pin={{ pinned: pinned.includes(boardType), onToggle: onTogglePin }}
                  testID={`gym-finder-filter-${boardType}`}
                />
              ))}
            </FiltersCard>
          </FilterSheetSection>
          {setup?.kind === 'moonboard' ? (
            <Text variant="footnote" tone="secondary" style={styles.caption}>
              {say(GYM_FINDER_COPY.filters.moonboardNotice)}
            </Text>
          ) : null}
          {setup?.kind === 'counts' && sole ? (
            <FilterSheetSection title={say(GYM_FINDER_COPY.filters.setup, { brand: formatBoardDisplayName(sole) })}>
              <Text variant="footnote" tone="secondary" style={styles.caption}>
                {say(GYM_FINDER_COPY.filters.confirmedCaption, {
                  confirmed: setup.confirmedGyms,
                  total: setup.totalGyms,
                  brand: formatBoardDisplayName(sole),
                })}
              </Text>
              <Text variant="subheadline" tone="secondary" style={styles.subhead}>
                {say(GYM_FINDER_COPY.filters.layout)}
              </Text>
              <FiltersCard>
                {setup.layouts.map((layout) => (
                  <GymFinderFacetRow
                    key={layout.id}
                    label={layout.label}
                    count={layout.count}
                    selected={filter.layoutIds?.includes(layout.id) ?? false}
                    value={layout.id}
                    onToggle={actions.toggleLayout}
                  />
                ))}
              </FiltersCard>
              {setup.sizes.length > 0 ? (
                <>
                  <Text variant="subheadline" tone="secondary" style={styles.subhead}>
                    {say(GYM_FINDER_COPY.filters.size)}
                  </Text>
                  <FiltersCard>
                    {setup.sizes.map((size) => (
                      <GymFinderFacetRow
                        key={size.label}
                        label={size.label}
                        count={size.count}
                        selected={size.sizeIds.every((sizeId) => filter.sizeIds?.includes(sizeId))}
                        value={size.sizeIds}
                        onToggle={actions.toggleSize}
                      />
                    ))}
                  </FiltersCard>
                </>
              ) : null}
              {setup.angleStates ? (
                <>
                  <Text variant="subheadline" tone="secondary" style={styles.subhead}>
                    {say(GYM_FINDER_COPY.filters.angle)}
                  </Text>
                  <FiltersCard>
                    {(['adjustable', 'fixed'] as const).map((angleState) => (
                      <GymFinderFacetRow
                        key={angleState}
                        label={say(ANGLE_LABELS[angleState])}
                        count={setup.angleStates?.[angleState] ?? 0}
                        selected={filter.angleStates?.includes(angleState) ?? false}
                        value={angleState}
                        onToggle={actions.toggleAngle}
                      />
                    ))}
                  </FiltersCard>
                </>
              ) : null}
              <FiltersCard>
                <SwitchRow
                  label={say(GYM_FINDER_COPY.filters.includeUnconfirmed)}
                  value={filter.includeUnconfirmed === true}
                  onValueChange={actions.setIncludeUnconfirmed}
                />
              </FiltersCard>
            </FilterSheetSection>
          ) : null}
          <FilterSheetSection title={say(GYM_FINDER_COPY.filters.more)}>
            <FiltersCard>
              <SwitchRow
                label={say(GYM_FINDER_COPY.filters.multiBoardType)}
                description={say(GYM_FINDER_COPY.filters.subtitle, { count: counts.multiBoardType })}
                value={filter.multiBoardTypeOnly === true}
                onValueChange={actions.setMultiBoardType}
              />
              <SwitchRow
                label={say(GYM_FINDER_COPY.filters.showHomeWalls)}
                description={say(GYM_FINDER_COPY.filters.homeWallCount, { count: counts.homeWalls })}
                value={filter.showHomeWalls === true}
                onValueChange={actions.setShowHomeWalls}
              />
            </FiltersCard>
          </FilterSheetSection>
        </View>
      ) : null}
    </ModalSheet>
  );
});

const styles = StyleSheet.create({
  body: { paddingHorizontal: spacing[4], paddingBottom: spacing[6] },
  caption: { paddingVertical: spacing[2] },
  subhead: { paddingTop: spacing[3], paddingBottom: spacing[2] },
  card: { borderRadius: borderRadius.lg, paddingHorizontal: spacing[4], overflow: 'hidden' },
});
