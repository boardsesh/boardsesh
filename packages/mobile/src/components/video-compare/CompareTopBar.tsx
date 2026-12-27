import { memo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AppMenu } from '../AppMenu';
import type { AppMenuAction } from '../AppMenu.types';
import { SheetTopBar } from '../SheetTopBar';

export type CompareMenuAction = AppMenuAction & { onSelect: () => void };

export type CompareTopBarProps = {
  title: string;
  /** Grade and angle, on their own line so a long climb name never cuts the grade. */
  subtitle: string | null;
  menu: CompareMenuAction[];
  /** The button for sharing, left of the menu. */
  share?: ReactNode;
  onClose: () => void;
  /** While something is being made: the way out stops that, as "Cancel", in place of the close. */
  onCancel?: () => void;
};

export const CompareTopBar = memo(function CompareTopBar({
  title,
  subtitle,
  menu,
  share,
  onClose,
  onCancel,
}: CompareTopBarProps) {
  const { t } = useTranslation('video');
  return (
    <SheetTopBar
      title={title}
      subtitle={subtitle ?? undefined}
      // A grade is never cut.
      wrapSubtitle
      leading={onCancel ? { kind: 'cancel', onPress: onCancel } : { kind: 'close', onPress: onClose }}
      trailingAccessory={
        share || menu.length > 0 ? (
          <>
            {share}
            {menu.length > 0 ? (
              <AppMenu
                iconName="more"
                accessibilityLabel={t('compare.options')}
                actions={menu}
                onSelectIndex={(index) => menu[index]?.onSelect()}
              />
            ) : null}
          </>
        ) : undefined
      }
    />
  );
});
