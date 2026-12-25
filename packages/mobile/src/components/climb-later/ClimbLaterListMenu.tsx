import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { AppMenu } from '../AppMenu';

/** The ⋯ of the Climb later list: Clear list. */
export function ClimbLaterListMenu({ onClear }: { onClear: () => void }) {
  const { t } = useTranslation('playlists');
  const actions = useMemo(
    () => [{ label: t('library.smart.climbLater.clear.action'), systemIcon: 'trash', destructive: true }],
    [t],
  );
  const handleSelect = useCallback(() => onClear(), [onClear]);
  return (
    <AppMenu iconName="more" accessibilityLabel={t('detail.actions')} actions={actions} onSelectIndex={handleSelect} />
  );
}
