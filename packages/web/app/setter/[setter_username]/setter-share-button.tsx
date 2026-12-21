'use client';

import React, { useCallback } from 'react';
import IconButton from '@mui/material/IconButton';
import { IosShare } from '@mui/icons-material';
import { useTranslation } from 'react-i18next';
import { useSnackbar } from '@/app/components/providers/snackbar-provider';
import { usePublicShare } from '@/app/hooks/use-public-share-url';

type SetterShareButtonProps = {
  username: string;
  displayName: string;
};

/** Share control for the setter page — `navigator.share`, so client-only. */
export default function SetterShareButton({ username, displayName }: SetterShareButtonProps) {
  const { t } = useTranslation('profile');
  const { showMessage } = useSnackbar();

  const sharePublicLink = usePublicShare(`/setter/${encodeURIComponent(username)}`);
  const handleShare = useCallback(async () => {
    await sharePublicLink({
      title: t('setter.shareTitle', { name: displayName }),
      text: t('setter.shareText', { name: displayName }),
      trackingEvent: 'Setter Shared',
      trackingProps: { username },
      onClipboardSuccess: () => showMessage(t('setter.linkCopied'), 'success'),
      onError: () => showMessage(t('setter.shareFailed'), 'error'),
    });
  }, [username, displayName, showMessage, t, sharePublicLink]);

  return (
    <IconButton onClick={handleShare} aria-label={t('setter.shareAriaLabel')} sx={{ minWidth: 44, minHeight: 44 }}>
      <IosShare />
    </IconButton>
  );
}
