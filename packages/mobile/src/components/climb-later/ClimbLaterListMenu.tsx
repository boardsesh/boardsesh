import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ClimbLaterClearScope } from '@boardsesh/shared-schema';
import { AppMenu } from '../AppMenu';

/** The ⋯ of the Climb later list: Remove sent climbs, while there are some, and Clear list. */
export function ClimbLaterListMenu({
  hasSent,
  onClear,
}: {
  hasSent: boolean;
  onClear: (scope: ClimbLaterClearScope) => void;
}) {
  const { t } = useTranslation('playlists');
  const rows = useMemo(() => {
    const clearList = { label: t('library.smart.climbLater.clear.action'), systemIcon: 'trash', destructive: true };
    const all = { scope: 'ALL' as const, action: clearList };
    // The same check as a send in the logbook.
    const removeSent = { label: t('library.smart.climbLater.removeSent.action'), systemIcon: 'checkmark.circle' };
    return hasSent ? [{ scope: 'SENT' as const, action: removeSent }, all] : [all];
  }, [hasSent, t]);
  const actions = useMemo(() => rows.map(({ action }) => action), [rows]);
  const handleSelect = useCallback((index: number) => onClear(rows[index].scope), [rows, onClear]);
  return (
    <AppMenu iconName="more" accessibilityLabel={t('detail.actions')} actions={actions} onSelectIndex={handleSelect} />
  );
}
