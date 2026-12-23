'use client';

import React, { useCallback, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';
import ExpandLessOutlined from '@mui/icons-material/ExpandLessOutlined';
import ExpandMoreOutlined from '@mui/icons-material/ExpandMoreOutlined';
import type { ViewportInsets } from '@boardsesh/gym-finder';
import SiteFooter from '@/app/components/site-chrome/site-footer';
import { themeTokens } from '@/app/theme/theme-config';
import { useFinderSheet, type SheetSnap } from './finder-sheet';
import styles from './gym-finder.module.css';

/** What the map half asks of the frame. */
export type FinderFrameControls = {
  /** Open a collapsed desktop panel (a pin picked while it was collapsed). */
  expand: () => void;
  /** A pin tap at peek raises the phone sheet to half. */
  raiseToHalf: () => void;
  /** The search field took focus: the phone sheet jumps to full first. */
  focusSearch: () => void;
  /** Map edges the panel or the sheet covers, so the camera centres in what is left. */
  coveredInsets: () => ViewportInsets;
  /**
   * A place card opened: show it from its top, its name and Directions first.
   * Also forgets a collapse's saved scroll, which would otherwise be put back
   * when the panel opens for the card.
   */
  scrollBodyTop: () => void;
};

type FinderFrameProps = {
  title: string;
  /** The SEO lead, at the top of the panel body. */
  lead: React.ReactNode;
  /**
   * Suggestions, a place card or Filters own the panel. The lead, and on a
   * phone the h1 too, step out of sight but stay in the document for crawlers.
   */
  takeover?: boolean;
  /** Board chips: server-rendered anchors to the facet pages. */
  chips: React.ReactNode;
  search?: React.ReactNode;
  map?: React.ReactNode;
  /** The client list: "In this area", search rows or the place card. */
  list?: React.ReactNode;
  /** Server-rendered sections under the list (Newly listed gyms and friends). */
  children: React.ReactNode;
  controlsRef?: React.Ref<FinderFrameControls>;
};

const PANEL_GAP_PX = 16;

/**
 * The frame of the full-viewport gym map: the map layer, and one panel that is
 * a floating card on desktop (collapse chevron) and a snap sheet on a phone
 * (handle button). Layout is CSS only (`gym-finder.module.css`); this component
 * owns the two controls and the scroll position a collapse must keep.
 */
export default function FinderFrame({
  title,
  lead,
  takeover = false,
  chips,
  search,
  map,
  list,
  children,
  controlsRef,
}: FinderFrameProps) {
  const { t } = useTranslation('gyms');
  const sheet = useFinderSheet();
  const [collapsed, setCollapsed] = useState(false);
  const panelRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const savedScroll = useRef(0);

  const setPanelCollapsed = useCallback((next: boolean) => {
    if (next && bodyRef.current) {
      savedScroll.current = bodyRef.current.scrollTop;
    }
    setCollapsed(next);
  }, []);

  // Expanding restores the list where the climber left it.
  useLayoutEffect(() => {
    if (!collapsed && bodyRef.current) {
      bodyRef.current.scrollTop = savedScroll.current;
    }
  }, [collapsed]);

  useImperativeHandle(
    controlsRef,
    () => ({
      expand: () => setPanelCollapsed(false),
      raiseToHalf: sheet.raiseToHalf,
      focusSearch: sheet.jumpToFull,
      scrollBodyTop: () => {
        savedScroll.current = 0;
        if (bodyRef.current) {
          bodyRef.current.scrollTop = 0;
        }
      },
      coveredInsets: () => {
        const covered = sheet.coveredHeight();
        if (covered > 0) {
          return { bottom: covered };
        }
        const panel = panelRef.current;
        const frame = panel?.parentElement?.getBoundingClientRect();
        if (!panel || !frame) {
          return {};
        }
        const rect = panel.getBoundingClientRect();
        // Collapsed, the panel is a short strip at the top: keep the width, give up the top.
        return collapsed ? { top: rect.bottom - frame.top } : { left: rect.right - frame.left + PANEL_GAP_PX };
      },
    }),
    [collapsed, setPanelCollapsed, sheet],
  );

  return (
    <main className={styles.frame} data-gym-finder-map="">
      <div ref={sheet.scrollerRef} className={styles.scroller}>
        <div className={`${styles.snap} ${styles.snapPeek}`} data-snap-point="peek" />
        <div className={`${styles.snap} ${styles.snapHalf}`} data-snap-point="half" />
        <div className={`${styles.snap} ${styles.snapFull}`} data-snap-point="full" />
        <div className={styles.mapLayer}>{map}</div>
        <section
          ref={panelRef}
          className={styles.panel}
          data-finder-panel=""
          data-collapsed={collapsed ? 'true' : 'false'}
          data-takeover={takeover ? 'true' : 'false'}
          aria-labelledby="gym-finder-title"
        >
          <button
            type="button"
            className={styles.handle}
            onClick={sheet.step}
            aria-label={handleLabel(t, sheet.snap)}
            aria-controls="gym-finder-body"
          >
            <span className={styles.grabber} aria-hidden="true" />
          </button>
          <Typography
            id="gym-finder-title"
            component="h1"
            variant="h6"
            className={styles.title}
            sx={{ fontWeight: themeTokens.typography.fontWeight.semibold }}
          >
            {title}
          </Typography>
          <div className={styles.searchRow}>
            {/* Suggestions render into the body, so a collapsed panel opens as soon as the field is used. */}
            <div className={styles.searchSlot} onFocusCapture={() => collapsed && setPanelCollapsed(false)}>
              {search}
            </div>
            <IconButton
              className={styles.collapse}
              onClick={() => setPanelCollapsed(!collapsed)}
              aria-expanded={!collapsed}
              aria-controls="gym-finder-body"
              aria-label={collapsed ? t('finder.panel.expand') : t('finder.panel.collapse')}
              sx={{ width: 44, height: 44 }}
            >
              {collapsed ? <ExpandMoreOutlined /> : <ExpandLessOutlined />}
            </IconButton>
          </div>
          <div className={styles.chips}>{chips}</div>
          <div ref={bodyRef} id="gym-finder-body" className={styles.body}>
            <div className={styles.lead}>{lead}</div>
            {list}
            {children}
            <div className={styles.footer}>
              <SiteFooter />
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}

function handleLabel(t: TFunction<'gyms'>, snap: SheetSnap): string {
  switch (snap) {
    case 'peek':
      return t('finder.sheet.peek');
    case 'half':
      return t('finder.sheet.half');
    case 'full':
      return t('finder.sheet.full');
  }
}
