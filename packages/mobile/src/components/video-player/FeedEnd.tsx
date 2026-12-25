import { useTranslation } from 'react-i18next';
import { EndPageView, type EndPageProps } from './EndPageView';

/** After the last video of the feed. No Add video: that needs a climb. */
export function FeedEnd(page: Omit<EndPageProps, 'title' | 'onAdd' | 'links' | 'onOpenLink'>) {
  const { t } = useTranslation('video');
  return <EndPageView {...page} title={t('pager.upToDate')} />;
}
