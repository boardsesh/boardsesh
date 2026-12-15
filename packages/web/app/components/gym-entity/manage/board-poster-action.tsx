import React from 'react';
import Button from '@mui/material/Button';
import PrintOutlined from '@mui/icons-material/PrintOutlined';
import { useTranslation } from 'react-i18next';
import type { UserBoard } from '@boardsesh/shared-schema';
import LocaleLink from '@/app/components/i18n/locale-link';
import { boardPosterConsoleHref } from '@/app/lib/board-poster';

/**
 * "Print poster" for one board row (#4415), or nothing when the board gets no
 * poster: a private Spraywall, a Spraywall with no slug yet, or an LED board
 * that is Followers, Invite-only or Only me. `boardPosterConsoleHref` applies
 * the poster page's own rule, so the console never offers a link that 404s for
 * a reason it could have known.
 */
export function BoardPosterAction({ board }: { board: UserBoard }) {
  const { t } = useTranslation('kiosk');
  const posterHref = boardPosterConsoleHref(board);
  if (!posterHref) {
    return null;
  }
  return (
    <Button
      size="small"
      component={LocaleLink}
      href={posterHref}
      startIcon={<PrintOutlined />}
      sx={{ textTransform: 'none' }}
    >
      {t('manage.boards.printPoster')}
    </Button>
  );
}
