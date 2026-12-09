'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import type { Map as LeafletMap, LayerGroup as LeafletLayerGroup } from 'leaflet';
import type * as LeafletNamespace from 'leaflet';
import { boardTypeLabel } from '@boardsesh/board-constants';
import type { Locale } from '@/app/lib/i18n/config';
import { localeHref } from '@/app/lib/i18n/locale-href';
import { themeTokens } from '@/app/theme/theme-config';
import { boardChips } from './directory-card-model';
import { clusterPins, type MapPin, type PinCluster } from './near-me-model';
import { attachDirectoryBasemap } from './gym-directory-basemap';

const MAP_HEIGHT = 420;

export type DirectoryMapLabels = {
  region: string;
  coverage: string;
  cluster: (count: number) => string;
};

type GymDirectoryMapProps = {
  /** The gyms with a pin in the result set on screen. Memoized by the caller. */
  pins: MapPin[];
  /** Pill numerator/denominator: pinned gyms out of gyms shown. */
  pinnedCount: number;
  shownCount: number;
  locale: Locale;
  labels?: DirectoryMapLabels;
};

/** Leaflet popups take an HTML string, so every interpolated value is escaped. */
function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * A Leaflet map of the gyms currently on screen.
 *
 * Three things here are load-bearing and none of them are stylistic:
 *
 *  - **Leaflet is imported at runtime, inside an effect, only once the
 *    container has a real size.** A Leaflet map initialised in a zero-size
 *    container computes its tile grid against 0x0 and renders grey forever, and
 *    below the breakpoint this map is `display: none`, so nothing should be
 *    downloaded for it at all. A `next/dynamic` or module-scope import ships
 *    the bundle to every visitor of a page most of them never open the map on.
 *  - **`ResizeObserver`, not a `setTimeout`.** The reveal transition, the
 *    breakpoint change and a window resize are all the same event to this
 *    component: the container got a size, or a different one. The first
 *    non-zero size initialises; every later one calls `invalidateSize()`.
 *  - **`attributionControl: true`.** The private board-location picker turns it
 *    off; a public page may not.
 */
export default function GymDirectoryMap({ pins, pinnedCount, shownCount, locale, labels }: GymDirectoryMapProps) {
  const { t } = useTranslation('gyms');
  const clusterLabel = labels?.cluster;
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const leafletRef = useRef<typeof LeafletNamespace | null>(null);
  const markerLayerRef = useRef<LeafletLayerGroup | null>(null);
  const [ready, setReady] = useState(false);
  const [darkMap, setDarkMap] = useState(true);

  const clusters = useMemo(() => clusterPins(pins), [pins]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') {
      return;
    }

    // Torn down in the cleanup and read by the async import continuation, so a
    // StrictMode double-invoke cannot leave a second map attached to a
    // container the first one already claimed.
    let disposed = false;
    let initialising = false;
    let disposeBasemap: (() => void) | undefined;

    const initialise = () => {
      if (initialising || mapRef.current) {
        return;
      }
      initialising = true;

      void Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]).then(([leaflet]) => {
        if (disposed || !containerRef.current || mapRef.current) {
          return;
        }

        const map = leaflet
          .map(containerRef.current, {
            zoomControl: true,
            // OSM's tile policy is not optional on a public page.
            attributionControl: true,
            scrollWheelZoom: false,
            // Leaflet's CSS zoom timer can outlive remove() during navigation.
            zoomAnimation: false,
            minZoom: 1,
            maxZoom: 19,
            maxBounds: [
              [-85, -Infinity],
              [85, Infinity],
            ],
            maxBoundsViscosity: 1,
          })
          .setView([25, 0], 2);

        disposeBasemap = attachDirectoryBasemap(map, leaflet, setDarkMap);

        leafletRef.current = leaflet;
        mapRef.current = map;
        markerLayerRef.current = leaflet.layerGroup().addTo(map);
        setReady(true);
      });
    };

    const observer = new ResizeObserver((entries) => {
      const hasSize = entries.some((entry) => entry.contentRect.width > 0 && entry.contentRect.height > 0);
      if (!hasSize) {
        return;
      }
      if (mapRef.current) {
        // Covers the toggle reveal, the breakpoint crossing and a plain window
        // resize with one line, and with no guessed delay.
        mapRef.current.invalidateSize();
        return;
      }
      initialise();
    });
    observer.observe(container);

    return () => {
      disposed = true;
      observer.disconnect();
      disposeBasemap?.();
      mapRef.current?.remove();
      mapRef.current = null;
      markerLayerRef.current = null;
      leafletRef.current = null;
      setReady(false);
    };
  }, []);

  // Markers are a separate pass so switching between browse and near-me results
  // redraws pins instead of tearing down and re-initialising the map.
  useEffect(() => {
    const leaflet = leafletRef.current;
    const map = mapRef.current;
    const layer = markerLayerRef.current;
    if (!ready || !leaflet || !map || !layer) {
      return;
    }

    layer.clearLayers();

    for (const cluster of clusters) {
      layer.addLayer(buildMarker(leaflet, cluster, { locale, t, clusterLabel }));
    }

    if (clusters.length > 0) {
      map.fitBounds(
        leaflet.latLngBounds(clusters.map((cluster) => [cluster.latitude, cluster.longitude] as [number, number])),
        { padding: [32, 32], maxZoom: 13 },
      );
    }
  }, [clusters, ready, locale, t, clusterLabel]);

  return (
    <Box sx={{ position: 'relative' }}>
      <Box
        ref={containerRef}
        role="region"
        aria-label={labels?.region ?? t('map.regionLabel')}
        data-testid="gym-directory-map"
        sx={{
          width: '100%',
          height: MAP_HEIGHT,
          borderRadius: `${themeTokens.borderRadius.lg}px`,
          border: '1px solid var(--separator)',
          overflow: 'hidden',
          backgroundColor: 'var(--semantic-surface)',
          '--directory-marker-ring': darkMap ? 'var(--semantic-background)' : 'var(--neutral-900)',
          '--directory-marker-core': darkMap ? 'var(--color-primary)' : 'var(--color-primary-fill)',
          // Leaflet paints its own pale grey ground behind the tile grid,
          // and it shows at every edge the tiles do not reach — panning, at the
          // poles, and for the split second before a tile lands. On a near-black
          // page that is a grey flash, so the container ground is a token too.
          // The chrome Leaflet injects (zoom buttons, attribution, popups) is
          // hardcoded white in its stylesheet for the same reason and gets the
          // same treatment: these are the only selectors here we do not own.
          '& .leaflet-container': { backgroundColor: 'var(--semantic-surface)' },
          // The zoom buttons are grey controls like every other secondary one:
          // the raised surface, the label-ink glyph and the opaque control edge
          // (4.38:1 on the raised surface, so the pair reads over any tile).
          '&& .leaflet-bar': { border: '1px solid var(--control-border)' },
          '& .leaflet-bar a, & .leaflet-bar a:hover': {
            backgroundColor: 'var(--semantic-surface-elevated)',
            borderBottomColor: 'var(--control-border)',
            color: 'var(--neutral-900)',
          },
          '&& .leaflet-control-attribution': {
            backgroundColor: 'var(--semantic-surface-overlay)',
            color: 'var(--neutral-500)',
          },
          '&& .leaflet-control-attribution a': { color: 'var(--color-primary)' },
          '& .leaflet-popup-content-wrapper, & .leaflet-popup-tip': {
            backgroundColor: 'var(--semantic-surface-elevated)',
            color: 'var(--neutral-900)',
          },
          '& .leaflet-popup-content a': { color: 'var(--color-primary)' },
          '& .leaflet-popup-close-button': { color: 'var(--neutral-500)' },
        }}
      />
      {/* The honest pill: partial pin coverage stated on the surface that has
          the gap, not buried in a footnote.

          Below the map: provider credits can wrap across its entire bottom
          edge, especially in translated layouts. A separate row never covers
          attribution, zoom controls, or pins. */}
      <Chip
        size="small"
        label={labels?.coverage ?? t('map.pinnedPill', { pinned: pinnedCount, total: shownCount, count: shownCount })}
        sx={{
          mt: 1,
          maxWidth: '100%',
          backgroundColor: 'var(--semantic-surface-elevated)',
          border: '1px solid var(--separator)',
          color: 'var(--neutral-900)',
          borderRadius: `${themeTokens.borderRadius.full}px`,
        }}
      />
    </Box>
  );
}

type TranslateFn = (key: string, options?: Record<string, unknown>) => string;

/**
 * THE ONE PLACE THE REPO'S `style`-PROP BAN CANNOT APPLY.
 *
 * `divIcon` and `bindPopup` take an HTML **string**, not a node — Leaflet parses
 * it and owns the element from then on. There is no MUI component to reach for
 * and no className that survives, so the markup below is built with inline
 * `style=` attributes by construction. What the rule still demands, and what
 * this file now honours, is that no literal colour survives: every value is a
 * CSS custom property from `app/components/index.css`, and they resolve because
 * Leaflet appends the marker inside the map container, which inherits `:root`.
 *
 * The ring follows the actual basemap through a scoped CSS variable: dark for
 * OpenFreeMap, light if WebGL fails and the raster fallback takes over.
 */

function buildMarker(
  leaflet: typeof LeafletNamespace,
  cluster: PinCluster,
  context: { locale: Locale; t: TranslateFn; clusterLabel?: (count: number) => string },
) {
  const { locale, t, clusterLabel } = context;

  if (!cluster.pin) {
    const icon = leaflet.divIcon({
      className: '',
      html: `<div style="display:flex;align-items:center;justify-content:center;min-width:32px;height:32px;padding:0 6px;background:var(--color-primary-fill);color:var(--color-on-primary);border:2px solid var(--directory-marker-ring);border-radius:var(--border-radius-full);font-size:12px;font-weight:600;">${cluster.count}</div>`,
      iconSize: [32, 32],
      iconAnchor: [16, 16],
    });
    return leaflet
      .marker([cluster.latitude, cluster.longitude], {
        icon,
        title: clusterLabel?.(cluster.count) ?? t('map.clusterLabel', { count: cluster.count }),
      })
      .bindPopup(
        `<strong>${escapeHtml(clusterLabel?.(cluster.count) ?? t('map.clusterLabel', { count: cluster.count }))}</strong>`,
      );
  }

  const pin = cluster.pin;
  // Leaflet's default marker icon is a bundled PNG that 404s under a hashed
  // asset pipeline, so every marker is a divIcon.
  const icon = leaflet.divIcon({
    className: '',
    html: '<div style="width:16px;height:16px;background:var(--directory-marker-core);border:3px solid var(--directory-marker-ring);border-radius:50%;"></div>',
    iconSize: [16, 16],
    iconAnchor: [8, 8],
  });

  // Locale-prefixed by hand: Leaflet builds this anchor outside React, so
  // `LocaleLink` cannot, and a bare `/gym/x` would bounce a `/de/gyms` visitor
  // into English.
  const internalHref =
    pin.href?.startsWith('/') && !pin.href.startsWith('//') && !/[\\\s]/.test(pin.href) ? pin.href : `/gym/${pin.slug}`;
  const href = escapeHtml(localeHref(internalHref, locale));
  const chips = boardChips(pin.boardSummaries)
    .map((chip) =>
      chip.angle > 0
        ? t('card.boardChip', { board: boardTypeLabel(chip.boardType), angle: chip.angle })
        : boardTypeLabel(chip.boardType),
    )
    .join(' · ');

  const popup = [
    `<a href="${href}" style="font-weight:600;">${escapeHtml(pin.name)}</a>`,
    pin.description ? `<div style="margin-top:4px;">${escapeHtml(pin.description)}</div>` : '',
    chips ? `<div style="margin-top:4px;">${escapeHtml(chips)}</div>` : '',
  ].join('');

  return leaflet.marker([pin.latitude, pin.longitude], { icon, title: pin.name }).bindPopup(popup);
}
