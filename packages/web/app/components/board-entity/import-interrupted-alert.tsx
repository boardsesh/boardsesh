import React from 'react';
import { useTranslation } from 'react-i18next';
import MuiAlert from '@mui/material/Alert';
import AlertTitle from '@mui/material/AlertTitle';
import Typography from '@mui/material/Typography';
import type { ImportResult } from '@/app/lib/data-sync/aurora/json-import';
import styles from './board-credential-card.module.css';

/** Why only part of the file came in, above the counts of what did. */
export function ImportInterruptedAlert({ partialError, partialErrorCode }: ImportResult) {
  const { t } = useTranslation('settings');
  if (!partialError) {
    return null;
  }
  // The same file stops at the same place again, so then the reason stands alone.
  const isFileProblem = partialErrorCode === 'BAD_USER_INPUT';
  return (
    <MuiAlert severity="warning" className={styles.unsyncedAlert}>
      <AlertTitle>{t('aurora.import.results.partialTitle')}</AlertTitle>
      {!isFileProblem && <Typography variant="body2">{t('aurora.import.results.partialBody')}</Typography>}
      <Typography
        variant="body2"
        color="text.secondary"
        component="div"
        sx={{ mt: isFileProblem ? 0 : 1, whiteSpace: 'pre-line' }}
      >
        {partialError}
      </Typography>
    </MuiAlert>
  );
}
