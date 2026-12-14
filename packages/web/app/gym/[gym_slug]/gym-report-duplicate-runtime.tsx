'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useSession } from 'next-auth/react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import FlagOutlined from '@mui/icons-material/FlagOutlined';
import { gymPageCtaClicked } from '@boardsesh/analytics';
import ReportDuplicateDialog from '@/app/components/gym-entity/report-duplicate-dialog';
import { trackGymFunnelEvent } from '@/app/lib/gym-funnel-analytics';

export type GymReportDuplicateCtaProps = {
  initialOpen?: boolean;
  gymUuid: string;
  gymName: string;
  latitude?: number | null;
  longitude?: number | null;
};

/**
 * Client island: a low-key "report a duplicate" flag on the public gym page. Any
 * signed-in climber who spots a second listing of this gym can point us at it; the
 * island renders nothing for logged-out visitors (the page's main SEO audience).
 */
export default function GymReportDuplicateCta({
  gymUuid,
  gymName,
  latitude,
  longitude,
  initialOpen = false,
}: GymReportDuplicateCtaProps) {
  const { t } = useTranslation('boards');
  const { status } = useSession();
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!initialOpen) {
      return;
    }
    container.current?.querySelector('button')?.focus();
    setOpen(true);
    trackGymFunnelEvent(gymPageCtaClicked({ cta: 'report-duplicate', gymUuid }));
  }, [initialOpen, gymUuid]);

  if (status !== 'authenticated') {
    return null;
  }

  return (
    <Box ref={container} sx={{ mb: 3 }}>
      <Button
        variant="text"
        size="small"
        startIcon={<FlagOutlined sx={{ fontSize: 16 }} />}
        onClick={() => {
          trackGymFunnelEvent(gymPageCtaClicked({ cta: 'report-duplicate', gymUuid }));
          setOpen(true);
        }}
        sx={{ textTransform: 'none', color: 'text.secondary' }}
      >
        {t('reportDuplicate.cta')}
      </Button>
      <ReportDuplicateDialog
        gymUuid={gymUuid}
        gymName={gymName}
        latitude={latitude}
        longitude={longitude}
        open={open}
        onClose={() => setOpen(false)}
      />
    </Box>
  );
}
