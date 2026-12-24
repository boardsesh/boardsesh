import VerifyEmailContent from '@/app/auth/verify-email/verify-email-content';
import I18nProvider from '@/app/components/providers/i18n-provider';
import { getLocale } from '@/app/lib/i18n/get-locale';
import { getServerTranslation } from '@/app/lib/i18n/server';
import { createNoIndexMetadata } from '@/app/lib/seo/metadata';

export async function generateMetadata() {
  const { t, locale } = await getServerTranslation('auth');
  return {
    ...createNoIndexMetadata({
      title: t('accountEmail.confirm'),
      description: t('accountEmail.confirmDetails'),
      locale,
    }),
    referrer: 'no-referrer' as const,
  };
}

// Serve this directly under /api/ so older iOS installs leave the browser open.
export default async function VerifyEmailPage() {
  const locale = await getLocale();
  return (
    <I18nProvider locale={locale} namespaces={['auth']}>
      <VerifyEmailContent />
    </I18nProvider>
  );
}
