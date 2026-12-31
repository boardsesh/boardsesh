import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { AppMenu } from '../AppMenu';

type Props = {
  /** Sends to look through for Instagram. */
  toShare: number;
  onShare: () => void;
  onSeeAll: () => void;
  /** Null while nothing can go back. */
  onUndoAll: (() => void) | null;
};

/** What is about the whole import and is seldom wanted. */
export function DoneMenu({ toShare, onShare, onSeeAll, onUndoAll }: Props) {
  const { t } = useTranslation('video');
  const rows = useMemo(
    () => [
      { label: t('yours.title'), systemIcon: 'video', run: onSeeAll },
      ...(toShare
        ? [{ label: t('wizard.done.instagram', { count: toShare }), systemIcon: 'camera', run: onShare }]
        : []),
      ...(onUndoAll
        ? [{ label: t('wizard.done.undoAll'), systemIcon: 'arrow.uturn.backward', dividerBefore: true, run: onUndoAll }]
        : []),
    ],
    [t, toShare, onShare, onSeeAll, onUndoAll],
  );
  const actions = useMemo(() => rows.map(({ run: _run, ...action }) => action), [rows]);
  return (
    <AppMenu
      iconName="more"
      accessibilityLabel={t('wizard.working.options')}
      actions={actions}
      onSelectIndex={(index) => rows[index]?.run()}
    />
  );
}
