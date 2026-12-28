'use client';

import React from 'react';
import { useTranslation } from 'react-i18next';
import Button from '@mui/material/Button';
import PrintOutlined from '@mui/icons-material/PrintOutlined';
import SettingsOutlined from '@mui/icons-material/SettingsOutlined';
import LocaleLink from '@/app/components/i18n/locale-link';

/**
 * Client island: the "Manage gym" entry on the public gym page, and beside it
 * "Print your poster", the QR code that brings climbers at the wall to this
 * page. The server only renders this for viewers who can edit the gym, and the
 * poster route lets an editor print a gym that isn't public yet.
 */
export default function GymPageManageButton({ gymSlug }: { gymSlug: string }) {
  const { t } = useTranslation('kiosk');
  return (
    <>
      <Button
        component={LocaleLink}
        href={`/gym/${gymSlug}/manage`}
        variant="outlined"
        startIcon={<SettingsOutlined />}
        sx={{ textTransform: 'none' }}
      >
        {t('gymPage.manageGym')}
      </Button>
      <Button
        component={LocaleLink}
        href={`/gym/${gymSlug}/poster`}
        variant="outlined"
        startIcon={<PrintOutlined />}
        sx={{ textTransform: 'none' }}
      >
        {t('gymPage.printPoster')}
      </Button>
    </>
  );
}
