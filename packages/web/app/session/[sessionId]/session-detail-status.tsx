'use client';

import { useTranslation } from 'react-i18next';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';
import ArrowBackOutlined from '@mui/icons-material/ArrowBackOutlined';
import LocaleLink from '@/app/components/i18n/locale-link';

export function SessionDetailStatus({
  isLoading,
  isError,
  retry,
}: {
  isLoading: boolean;
  isError: boolean;
  retry: () => void;
}) {
  const { t } = useTranslation('session');
  if (isLoading) {
    return <CircularProgress />;
  }
  if (isError) {
    return (
      <Box role="alert" sx={{ p: 2 }}>
        <Typography>{t('summary.loadErrorTitle')}</Typography>
        <Button onClick={retry}>{t('summary.retry')}</Button>
      </Box>
    );
  }
  return (
    <Box sx={{ p: 2 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
        <IconButton component={LocaleLink} href="/">
          <ArrowBackOutlined />
        </IconButton>
        <Typography variant="h6">{t('detail.notFound.title')}</Typography>
      </Box>
      <Typography color="text.secondary">{t('detail.notFound.subtitle')}</Typography>
    </Box>
  );
}
