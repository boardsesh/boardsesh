import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { MoreForm } from '../../MoreForm';
import { useMovableFormRows } from '../../section-layout/use-movable-form-rows';
import { hapticSelection } from '../../../lib/haptics';
import type { DiscoverSectionId } from '../../../lib/discover/discover-sections';
import { buildDiscoverSettingsModel } from './discover-settings-model';
import { useDiscoverSectionControls } from './use-discover-section-controls';

/**
 * Settings › Discover: show, hide and reorder the Discover shelves, For you and
 * the community shelves included (#6726), then Restore default. Every change
 * reports one `Setting Changed` under the `discoverScreen` page.
 */
export function DiscoverSettingsScreen() {
  const { t } = useTranslation('common');
  const { rows, onVisibleChange, onMove, restoreDefaults, canRestoreDefaults } = useDiscoverSectionControls();
  // The native form's switch has no buzz of its own.
  const onSectionChange = useCallback(
    (sectionId: DiscoverSectionId, visible: boolean) => {
      hapticSelection();
      onVisibleChange(sectionId, visible);
    },
    [onVisibleChange],
  );
  const movableSections = useMovableFormRows({
    rows,
    onVisibleChange,
    onMove,
    testID: 'discover-settings-sections',
  });
  const model = useMemo(
    () =>
      buildDiscoverSettingsModel({
        t,
        movableSections,
        onSectionChange,
        canRestoreDefaults,
        onRestoreDefaults: restoreDefaults,
      }),
    [t, movableSections, onSectionChange, canRestoreDefaults, restoreDefaults],
  );
  return <MoreForm model={model} />;
}
