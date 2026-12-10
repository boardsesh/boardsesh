'use client';

import React, { useEffect, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import FlagOutlined from '@mui/icons-material/FlagOutlined';
import { useTranslation } from 'react-i18next';
import { useMarketingSession } from '@/app/components/marketing/marketing-session-store';
import type { GymReportDuplicateCtaProps } from './gym-report-duplicate-runtime';

export default function GymReportDuplicateCta(props: GymReportDuplicateCtaProps) {
  const { t } = useTranslation('boards');
  const { t: common } = useTranslation('common');
  const { session } = useMarketingSession();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [Runtime, setRuntime] = useState<React.ComponentType<GymReportDuplicateCtaProps> | null>(null);
  const [failed, setFailed] = useState(false);
  const activate = () => {
    setFailed(false);
    void Promise.all([import('./gym-report-duplicate-runtime'), import('./gym-interaction-providers')])
      .then(([{ default: Component }, { default: Providers }]) => {
        if (!mounted.current) {
          return;
        }
        setRuntime(
          () =>
            function DuplicateRuntime(runtimeProps: GymReportDuplicateCtaProps) {
              return (
                <Providers>
                  <Component {...runtimeProps} initialOpen />
                </Providers>
              );
            },
        );
      })
      .catch(() => {
        if (mounted.current) {
          setFailed(true);
        }
      });
  };
  if (session.status !== 'authenticated') {
    return null;
  }
  if (Runtime) {
    return <Runtime {...props} />;
  }
  return (
    <Box sx={{ mb: 3 }}>
      <Button
        variant="text"
        size="small"
        startIcon={<FlagOutlined sx={{ fontSize: 16 }} />}
        onClick={activate}
        sx={{ textTransform: 'none', color: 'text.secondary' }}
      >
        {failed ? common('actions.retry') : t('reportDuplicate.cta')}
      </Button>
    </Box>
  );
}
