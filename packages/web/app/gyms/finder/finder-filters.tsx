'use client';

import React, { useEffect, useMemo, useRef } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';
import CloseOutlined from '@mui/icons-material/CloseOutlined';
import { boardTypeLabel } from '@boardsesh/board-constants';
import {
  GYM_FINDER_COPY,
  copy,
  facetCounts,
  renderCopy,
  type AngleStateFilter,
  type CopyParam,
  type FinderGym,
  type GymFinderCopyKey,
  type GymFinderFilter,
  type Translate,
} from '@boardsesh/gym-finder';
import { themeTokens } from '@/app/theme/theme-config';
import { FinderFacetRow, FinderSwitchRow } from './finder-facet-row';
import type { FinderFilterActions } from './use-finder-filter';

const ANGLE_LABELS: Record<AngleStateFilter, GymFinderCopyKey> = {
  adjustable: GYM_FINDER_COPY.filters.adjustable,
  fixed: GYM_FINDER_COPY.filters.fixed,
};

type FinderFiltersProps = {
  filter: GymFinderFilter;
  actions: FinderFilterActions;
  /** Every gym in the settled view, before any filter: each count is over these. */
  gymsInView: readonly FinderGym[];
  /** Board types this visitor may see; a type still behind its launch flag is never named. */
  isVisibleType: (boardType: string) => boolean;
  translate: Translate;
  /** The page's locale, for the counts. */
  locale: string;
  closeLabel: string;
  /** ✕ or Escape. The caller puts focus back on the Filters chip. */
  onClose: () => void;
};

const sectionTitleSx = {
  mt: 2,
  mb: 0.5,
  px: 1,
  fontWeight: themeTokens.typography.fontWeight.semibold,
} as const;

/**
 * The Filters view (verdict §3), in the panel on desktop and in the sheet on a
 * phone: ✕ leading, "Filters" with the matching count, Reset trailing. Every
 * change applies at once. Counts are gyms in the view from the shared
 * `facetCounts`, the same numbers the app shows; setup counts take confirmed
 * setups only, and the caption says so. No degrees, no spray walls.
 */
export default function FinderFilters({
  filter,
  actions,
  gymsInView,
  isVisibleType,
  translate,
  locale,
  closeLabel,
  onClose,
}: FinderFiltersProps) {
  const counts = useMemo(() => facetCounts(gymsInView, filter), [gymsInView, filter]);
  const closeRef = useRef<HTMLButtonElement>(null);
  const formatCount = useMemo(() => {
    const numberFormat = new Intl.NumberFormat(locale);
    return (count: number) => numberFormat.format(count);
  }, [locale]);
  // Keyboard and screen-reader users land in the view they opened, on its way out.
  useEffect(() => {
    closeRef.current?.focus();
  }, []);
  const say = (key: GymFinderCopyKey, params?: Record<string, CopyParam>) => renderCopy(copy(key, params), translate);
  const picked = filter.boardTypes ?? [];
  const sole = picked.length === 1 ? picked[0] : null;
  const { setup } = counts;

  return (
    <Box
      component="section"
      aria-labelledby="gym-finder-filters-title"
      data-finder-filters=""
      onKeyDown={(event: React.KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 0.5 }}>
        <IconButton
          ref={closeRef}
          aria-label={closeLabel}
          onClick={onClose}
          edge="start"
          sx={{ width: 44, height: 44 }}
        >
          <CloseOutlined />
        </IconButton>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography
            id="gym-finder-filters-title"
            component="h2"
            variant="subtitle1"
            sx={{ fontWeight: themeTokens.typography.fontWeight.semibold, lineHeight: 1.2 }}
          >
            {say(GYM_FINDER_COPY.filters.title)}
          </Typography>
          <Typography variant="body2" color="text.secondary" role="status">
            {say(GYM_FINDER_COPY.filters.subtitle, { count: counts.matched })}
          </Typography>
        </Box>
        <Button onClick={actions.reset} sx={{ minHeight: 44 }}>
          {say(GYM_FINDER_COPY.filters.reset)}
        </Button>
      </Box>

      <Typography component="h3" variant="subtitle2" sx={sectionTitleSx}>
        {say(GYM_FINDER_COPY.filters.board)}
      </Typography>
      {counts.boardTypes
        .filter(({ boardType }) => isVisibleType(boardType))
        .map(({ boardType, count }) => (
          <FinderFacetRow
            key={boardType}
            label={boardTypeLabel(boardType)}
            count={count}
            formatCount={formatCount}
            selected={picked.includes(boardType)}
            onToggle={() => actions.toggleBoardType(boardType)}
          />
        ))}

      {setup?.kind === 'moonboard' ? (
        <Typography variant="body2" color="text.secondary" sx={{ px: 1, py: 1 }}>
          {say(GYM_FINDER_COPY.filters.moonboardNotice)}
        </Typography>
      ) : null}

      {setup?.kind === 'counts' && sole ? (
        <>
          <Typography component="h3" variant="subtitle2" sx={sectionTitleSx}>
            {say(GYM_FINDER_COPY.filters.setup, { brand: boardTypeLabel(sole) })}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ px: 1, pb: 1 }}>
            {say(GYM_FINDER_COPY.filters.confirmedCaption, {
              confirmed: setup.confirmedGyms,
              total: setup.totalGyms,
              brand: boardTypeLabel(sole),
            })}
          </Typography>
          {setup.layouts.length > 0 ? <FacetHeading>{say(GYM_FINDER_COPY.filters.layout)}</FacetHeading> : null}
          {setup.layouts.map((layout) => (
            <FinderFacetRow
              key={layout.id}
              label={layout.label}
              count={layout.count}
              formatCount={formatCount}
              selected={filter.layoutIds?.includes(layout.id) ?? false}
              onToggle={() => actions.toggleLayout(layout.id)}
            />
          ))}
          {setup.sizes.length > 0 ? <FacetHeading>{say(GYM_FINDER_COPY.filters.size)}</FacetHeading> : null}
          {setup.sizes.map((size) => (
            <FinderFacetRow
              key={size.label}
              label={size.label}
              count={size.count}
              formatCount={formatCount}
              selected={size.sizeIds.every((sizeId) => filter.sizeIds?.includes(sizeId))}
              onToggle={() => actions.toggleSize(size.sizeIds)}
            />
          ))}
          {setup.angleStates ? <FacetHeading>{say(GYM_FINDER_COPY.filters.angle)}</FacetHeading> : null}
          {setup.angleStates
            ? (['adjustable', 'fixed'] as const).map((angleState) => (
                <FinderFacetRow
                  key={angleState}
                  label={say(ANGLE_LABELS[angleState])}
                  count={setup.angleStates?.[angleState] ?? 0}
                  formatCount={formatCount}
                  selected={filter.angleStates?.includes(angleState) ?? false}
                  onToggle={() => actions.toggleAngle(angleState)}
                />
              ))
            : null}
          <FinderSwitchRow
            label={say(GYM_FINDER_COPY.filters.includeUnconfirmed)}
            checked={filter.includeUnconfirmed === true}
            onChange={actions.setIncludeUnconfirmed}
          />
        </>
      ) : null}

      <Typography component="h3" variant="subtitle2" sx={sectionTitleSx}>
        {say(GYM_FINDER_COPY.filters.more)}
      </Typography>
      <FinderSwitchRow
        label={say(GYM_FINDER_COPY.filters.multiBoardType)}
        description={say(GYM_FINDER_COPY.filters.subtitle, { count: counts.multiBoardType })}
        checked={filter.multiBoardTypeOnly === true}
        onChange={actions.setMultiBoardType}
      />
      <FinderSwitchRow
        label={say(GYM_FINDER_COPY.filters.showHomeWalls)}
        description={say(GYM_FINDER_COPY.filters.homeWallCount, { count: counts.homeWalls })}
        checked={filter.showHomeWalls === true}
        onChange={actions.setShowHomeWalls}
      />
    </Box>
  );
}

function FacetHeading({ children }: { children: React.ReactNode }) {
  return (
    <Typography component="h4" variant="body2" color="text.secondary" sx={{ px: 1, pt: 1.5 }}>
      {children}
    </Typography>
  );
}
