'use client';

import React from 'react';
import { useTranslation } from 'react-i18next';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';

/** The required-reason form behind every invite points veto and restore (claim-review style). */
export function ReasonForm({
  reason,
  setReason,
  hint,
  failed,
  pending,
  disabled,
  confirmLabel,
  earnsPoints,
  cancel,
  confirm,
}: {
  reason: string;
  setReason: (reason: string) => void;
  hint?: string;
  failed: boolean;
  pending: boolean;
  disabled: boolean;
  confirmLabel: string;
  earnsPoints: boolean;
  cancel: () => void;
  confirm: () => void;
}) {
  const { t } = useTranslation('referralAdmin');
  return (
    <Stack spacing={1}>
      {hint && (
        <Typography variant="body2" color="text.secondary">
          {hint}
        </Typography>
      )}
      <TextField
        required
        label={t('audit.reason')}
        size="small"
        value={reason}
        disabled={pending}
        slotProps={{ htmlInput: { maxLength: 500 } }}
        onChange={(event) => setReason(event.target.value)}
      />
      {failed && <Alert severity="error">{t('saveFailed')}</Alert>}
      <Stack direction="row" spacing={1}>
        <Button onClick={cancel} disabled={pending}>
          {t('cancel')}
        </Button>
        <Button
          variant="outlined"
          color={earnsPoints ? 'primary' : 'error'}
          disabled={!reason.trim() || pending || disabled}
          onClick={confirm}
        >
          {confirmLabel}
        </Button>
      </Stack>
    </Stack>
  );
}
