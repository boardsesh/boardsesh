import React from 'react';
import Alert from '@mui/material/Alert';
import Container from '@mui/material/Container';
import MuiLink from '@mui/material/Link';
import Typography from '@mui/material/Typography';
import { createNoIndexMetadata } from '@/app/lib/seo/metadata';
import { checkAdmin } from '@/app/lib/admin/check-admin';
import { getServerTranslation } from '@/app/lib/i18n/server';
import LocaleLink from '@/app/components/i18n/locale-link';
import AffiliateDashboard from '@/app/components/admin/affiliates/affiliate-dashboard';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const { t, locale } = await getServerTranslation('referralAdmin');
  return createNoIndexMetadata({
    title: t('title'),
    description: t('intro'),
    path: '/admin/affiliates',
    locale,
  });
}

export default async function AdminAffiliatesPage() {
  const access = await checkAdmin();
  if (!access.authenticated || !access.hasGlobalAdmin) {
    const { t } = await getServerTranslation('admin');
    const denied = access.authenticated && access.boardScopedOnly ? t('auth.boardScopedNoAccess') : t('auth.noAccess');
    return (
      <Container maxWidth="md" sx={{ pt: 'calc(var(--global-header-height) + 32px)' }}>
        <Alert severity={access.authenticated ? 'error' : 'warning'}>
          {access.authenticated ? denied : t('auth.signInRequired')}
        </Alert>
      </Container>
    );
  }
  const { t } = await getServerTranslation('referralAdmin');
  return (
    <Container maxWidth="lg" sx={{ pt: 'calc(var(--global-header-height) + 32px)', pb: 6 }}>
      <MuiLink component={LocaleLink} href="/admin" underline="hover">
        {t('back')}
      </MuiLink>
      <Typography component="h1" variant="h4" sx={{ mt: 2, fontWeight: 700 }}>
        {t('title')}
      </Typography>
      <Typography color="text.secondary" sx={{ mt: 1, mb: 3 }}>
        {t('intro')}
      </Typography>
      <AffiliateDashboard adminId={access.userId} />
    </Container>
  );
}
