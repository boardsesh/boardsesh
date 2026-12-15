import { useTranslation } from 'react-i18next';
import { resolveBetaVideoFilter } from '@boardsesh/shared-schema';
import type { ClimbFilters } from '../../lib/climb-filter-types';
import { betaVideoFilterLabel, betaVideoFilterOptions, betaVideoFilterPatch } from '../../lib/beta-video-filter';
import { AppMenu } from '../AppMenu';

type BetaVideoFilterMenuProps = {
  filters: ClimbFilters;
  isAuthenticated: boolean;
  onChange: (patch: Partial<ClimbFilters>) => void;
};

/** The RN sheet's beta menu, using the same choices as its quick-filter capsule. */
export function BetaVideoFilterMenu({ filters, isAuthenticated, onChange }: BetaVideoFilterMenuProps) {
  const { t } = useTranslation('climbs');
  const selected = resolveBetaVideoFilter(filters);
  const selectedLabel = betaVideoFilterLabel(selected, t);
  const options = betaVideoFilterOptions(isAuthenticated, t);
  return (
    <AppMenu
      key={`beta-${isAuthenticated}`}
      label={selectedLabel}
      accessibilityLabel={`${t('mobile.filter.betaVideos')}, ${selectedLabel}`}
      actions={options.map(({ key, label }) => ({ label, selected: key === selected }))}
      onSelectIndex={(index) => {
        const option = options[index];
        if (option) {
          onChange(betaVideoFilterPatch(option.key));
        }
      }}
    />
  );
}
