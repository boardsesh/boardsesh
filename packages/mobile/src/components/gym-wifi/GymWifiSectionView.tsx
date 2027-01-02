import { useTranslation } from 'react-i18next';
import { AppMenu } from '../AppMenu';
import { ShelfSection } from '../ShelfHeader';
import { GymWifiCardView, type GymWifiCardViewProps } from './GymWifiCardView';

export type GymWifiSectionViewProps = GymWifiCardViewProps & {
  /** For staff who can save the gym's network. */
  onEdit?: () => void;
  /** For whoever can take it down, which our own admins can too. */
  onRemove?: () => void;
};

/** "Gym Wi-Fi" on the gym's page, with what staff can do about it behind the ⋯. */
export function GymWifiSectionView({ onEdit, onRemove, ...card }: GymWifiSectionViewProps) {
  const { t } = useTranslation('boards');
  const choices = [
    ...(onEdit ? [{ label: t('mobile.gymWifi.edit'), systemIcon: 'pencil', onPress: onEdit }] : []),
    ...(onRemove
      ? [{ label: t('mobile.gymWifi.remove.action'), systemIcon: 'trash', destructive: true, onPress: onRemove }]
      : []),
  ];
  const menu =
    choices.length > 0 ? (
      <AppMenu
        iconName="more"
        iconAppearance="plain"
        accessibilityLabel={t('mobile.gymWifi.options')}
        actions={choices}
        onSelectIndex={(index) => choices[index]?.onPress()}
      />
    ) : null;
  return (
    <ShelfSection title={t('mobile.gymWifi.title')} trailing={menu} testID="gym-page-wifi">
      <GymWifiCardView {...card} />
    </ShelfSection>
  );
}
