import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { useTellMe } from '../../lib/long-tasks/notices/use-tell-me';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';

/**
 * "Tell me when it's done", under the tasks it is about: the one place in the long tasks that may bring up the phone's
 * question about notifications. After a no it leads to the phone's settings. Nothing once notifications are on, or
 * when none of the tasks would send one. `ids` stays the same array between renders.
 */
export const TellMeRow = memo(function TellMeRow({ ids }: { ids: readonly string[] }) {
  const { t } = useTranslation('common');
  const tellMe = useTellMe(ids);
  if (!tellMe) {
    return null;
  }
  const isAsking = tellMe.kind === 'ask';
  return (
    <InsetGroupedList>
      <InsetGroupedActionRow
        icon={isAsking ? 'notification' : 'settings'}
        label={isAsking ? t('mobile.longTasks.tellMe.ask') : t('mobile.longTasks.tellMe.settings')}
        onPress={tellMe.press}
        testID={`tell-me-${tellMe.kind}`}
      />
    </InsetGroupedList>
  );
});
