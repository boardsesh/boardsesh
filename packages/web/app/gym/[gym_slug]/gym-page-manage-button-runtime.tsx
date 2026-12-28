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
 * page. The server only renders this for viewers who can edit the gym.
 *
 * `posterSlug` is the gym's own slug when climbers can open its page (public,
 * with a slug), else null: a private gym's poster would point climbers at a
 * page they can't see, and a gym reached by uuid has no poster URL.
 */
export default function GymPageManageButton({ gymSlug, posterSlug }: { gymSlug: string; posterSlug?: string | null }) {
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
      {posterSlug ? (
        <Button
          component={LocaleLink}
          href={`/gym/${posterSlug}/poster`}
          variant="outlined"
          startIcon={<PrintOutlined />}
          sx={{ textTransform: 'none' }}
        >
          {t('gymPage.printPoster')}
        </Button>
      ) : null}
    </>
  );
}
