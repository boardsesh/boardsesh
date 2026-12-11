import type React from 'react';
import type { BoardRouteParameters } from '@/app/lib/types';
import I18nProvider from '@/app/components/providers/i18n-provider';
import { getLocale } from '@/app/lib/i18n/get-locale';
import ConfigBoardLayout from '@/app/components/climb-front-door/config-board-layout';

export { generateMetadata } from '@/app/components/climb-front-door/config-board-layout';

/** Application list pages retain their client translation scope. */
export default async function BoardLayout(props: { params: Promise<BoardRouteParameters>; children: React.ReactNode }) {
  const locale = await getLocale();
  const shell = await ConfigBoardLayout(props);
  return (
    <I18nProvider locale={locale} namespaces={['climbs', 'feed']}>
      {shell}
    </I18nProvider>
  );
}
