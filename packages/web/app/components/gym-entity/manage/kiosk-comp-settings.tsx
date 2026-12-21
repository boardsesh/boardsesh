'use client';

// Comp setting for the kiosk editor: one switch, on by default. Off keeps a
// comp on one of this kiosk's boards from taking over the screen or adding its
// lead-up card, for a screen that should always show the boards.

import React from 'react';
import { useTranslation } from 'react-i18next';
import Box from '@mui/material/Box';
import Switch from '@mui/material/Switch';
import FormControlLabel from '@mui/material/FormControlLabel';
import FormHelperText from '@mui/material/FormHelperText';

type KioskCompSettingsProps = {
  showComps: boolean;
  onToggle: (shown: boolean) => void;
};

export default function KioskCompSettings({ showComps, onToggle }: KioskCompSettingsProps) {
  const { t } = useTranslation('kiosk');

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
      <FormControlLabel
        control={<Switch checked={showComps} onChange={(event) => onToggle(event.target.checked)} />}
        label={t('manage.editor.compsSwitch')}
      />
      <FormHelperText>{t('manage.editor.compsHelper')}</FormHelperText>
    </Box>
  );
}
