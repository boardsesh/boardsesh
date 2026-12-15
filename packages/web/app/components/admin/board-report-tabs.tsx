'use client';

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'next/navigation';
import Box from '@mui/material/Box';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import { useLocaleRouter, usePathnameWithoutLocale } from '@/app/lib/i18n/use-locale-router';
import BoardSetupChangesPanel from './board-setup-changes-panel';
import BoardSerialClaimsPanel from './board-serial-claims-panel';
import { boardReportsTabHref, type BoardReportsTab } from './board-setup-changes-logic';

/** Only load the selected queue. Keep its tab in the URL for a reload or a shared link. */
export default function BoardReportTabs({
  initialTab,
  children,
}: {
  initialTab: BoardReportsTab;
  children: React.ReactNode;
}) {
  const { t } = useTranslation('admin');
  const router = useLocaleRouter();
  const pathname = usePathnameWithoutLocale();
  const searchParams = useSearchParams();
  const [tab, setTab] = useState(initialTab);
  const changeTab = (next: BoardReportsTab) => {
    setTab(next);
    router.replace(boardReportsTabHref(pathname, searchParams.toString(), next), { scroll: false });
  };
  const tabSx = { textTransform: 'none', minHeight: 44 } as const;
  return (
    <Box>
      <Tabs
        value={tab}
        onChange={(_event, next: BoardReportsTab) => changeTab(next)}
        variant="scrollable"
        allowScrollButtonsMobile
        sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}
      >
        <Tab value="reports" label={t('boardReports.tabs.reports')} sx={tabSx} />
        <Tab value="serial-claims" label={t('boardReports.tabs.serialClaims')} sx={tabSx} />
        <Tab value="setup-changes" label={t('boardReports.tabs.setupChanges')} sx={tabSx} />
      </Tabs>
      {tab === 'reports' && children}
      {tab === 'serial-claims' && <BoardSerialClaimsPanel />}
      {tab === 'setup-changes' && <BoardSetupChangesPanel />}
    </Box>
  );
}
