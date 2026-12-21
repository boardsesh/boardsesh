import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { SwitchRow } from '../SwitchRow';
import { confirmNameConsent } from './comp-confirm';

type CompNameConsentSwitchProps = {
  compUuid: string;
  label: string;
  description: string;
  value: boolean;
  onChange: (next: boolean) => void;
};

/**
 * "Show name on screens". Turning it on asks the host, once per comp, to
 * confirm the climbers agreed; turning it off never asks.
 */
export function CompNameConsentSwitch({ compUuid, label, description, value, onChange }: CompNameConsentSwitchProps) {
  const { t } = useTranslation('comps');
  const handleChange = useCallback(
    async (next: boolean) => {
      if (!next) {
        onChange(false);
        return;
      }
      const agreed = await confirmNameConsent(compUuid, {
        title: t('consent.title'),
        body: t('consent.body'),
        confirm: t('consent.confirm'),
        cancel: t('consent.cancel'),
      });
      if (agreed) {
        onChange(true);
      }
    },
    [compUuid, onChange, t],
  );
  return (
    <SwitchRow
      label={label}
      description={description}
      wrapDescription
      value={value}
      onValueChange={(next) => void handleChange(next)}
    />
  );
}
