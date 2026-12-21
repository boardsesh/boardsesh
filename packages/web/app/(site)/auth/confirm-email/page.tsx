import { createNoIndexMetadata } from '@/app/lib/seo/metadata';
import { getLocale } from '@/app/lib/i18n/get-locale';
import { getServerTranslation } from '@/app/lib/i18n/server';
import I18nProvider from '@/app/components/providers/i18n-provider';
import ConfirmEmailContent from '@/app/auth/confirm-email/confirm-email-content';

export async function generateMetadata() {
  const { t, locale } = await getServerTranslation('auth');
  return {
    ...createNoIndexMetadata({
      title: t('accountEmail.confirm'),
      description: t('accountEmail.confirmDetails'),
      path: '/auth/confirm-email',
      locale,
    }),
    referrer: 'no-referrer' as const,
  };
}

export default async function ConfirmEmailPage() {
  const locale = await getLocale();
  return (
    <I18nProvider locale={locale} namespaces={['auth']}>
      <ConfirmEmailContent />
    </I18nProvider>
  );
}
