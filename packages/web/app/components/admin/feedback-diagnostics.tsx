'use client';

import { useTranslation } from 'react-i18next';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import MuiLink from '@mui/material/Link';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import type { AppFeedbackReport } from '@boardsesh/shared-schema';

type Diagnostics = NonNullable<NonNullable<AppFeedbackReport['context']>['diagnostics']>;

export function FeedbackDiagnostics({
  diagnostics,
  setSnackbar,
}: {
  diagnostics?: Diagnostics | null;
  setSnackbar: (message: string) => void;
}) {
  const { t } = useTranslation('admin');
  if (!diagnostics) {
    return null;
  }
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      <Typography variant="subtitle2">{t('feedback.diagnostics.title')}</Typography>
      <TextField
        multiline
        fullWidth
        size="small"
        label={t('feedback.diagnostics.context')}
        value={JSON.stringify(diagnostics, null, 2)}
        slotProps={{ input: { readOnly: true } }}
      />
      <Button
        size="small"
        startIcon={<ContentCopyIcon />}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(JSON.stringify(diagnostics, null, 2));
            setSnackbar(t('feedback.diagnostics.copied'));
          } catch {
            setSnackbar(t('feedback.snackbar.copyFailed'));
          }
        }}
      >
        {t('feedback.diagnostics.copy')}
      </Button>
      {diagnostics.launchId && (
        <TextField
          size="small"
          label={t('feedback.diagnostics.sentryQuery')}
          value={`launch_id:${JSON.stringify(diagnostics.launchId)}`}
          slotProps={{ input: { readOnly: true } }}
        />
      )}
      {diagnostics.launchId && (
        <MuiLink
          href={`https://boardsesh.sentry.io/issues/?query=${encodeURIComponent(`launch_id:${JSON.stringify(diagnostics.launchId)}`)}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t('feedback.diagnostics.openSentry')}
        </MuiLink>
      )}
      {diagnostics.previousLaunchId && (
        <TextField
          size="small"
          label={t('feedback.diagnostics.previousSentryQuery')}
          value={`launch_id:${JSON.stringify(diagnostics.previousLaunchId)}`}
          slotProps={{ input: { readOnly: true } }}
        />
      )}
      {diagnostics.posthogDistinctId && (
        <TextField
          size="small"
          label={t('feedback.diagnostics.posthogQuery')}
          value={`distinct_id = '${diagnostics.posthogDistinctId.replaceAll("'", "''")}'`}
          slotProps={{ input: { readOnly: true } }}
        />
      )}
      {diagnostics.easClientId && (
        <TextField
          size="small"
          label={t('feedback.diagnostics.observeQuery')}
          value={`easClientId=${diagnostics.easClientId}`}
          slotProps={{ input: { readOnly: true } }}
        />
      )}
    </Box>
  );
}
