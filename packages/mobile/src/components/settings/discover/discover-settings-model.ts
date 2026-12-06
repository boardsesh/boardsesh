import type { DiscoverSectionId } from '../../../lib/discover/discover-sections';
import type { MoreFormModel } from '../../MoreForm.types';
import { movableFormRows, type MovableFormRows } from '../../section-layout/section-layout-form-rows';
import type { SettingsTranslate } from '../root/settings-pages';

export type DiscoverSettingsModelInput = {
  t: SettingsTranslate;
  /** How the shelves draw: one hosted row on iOS and the browser, native switches with ↑/↓ on Android. */
  movableSections: MovableFormRows<DiscoverSectionId>;
  onSectionChange: (sectionId: DiscoverSectionId, visible: boolean) => void;
  canRestoreDefaults: boolean;
  onRestoreDefaults: () => void;
};

/**
 * Settings › Discover (#6726): the hub's shelves with their switches and ↑/↓
 * arrows, then Restore default. A hidden shelf does no work on the hub.
 */
export function buildDiscoverSettingsModel(input: DiscoverSettingsModelInput): MoreFormModel {
  const { t } = input;
  return {
    sections: [
      {
        key: 'sections',
        title: t('mobile.settings.discoverSections.groupTitle'),
        footer: t('mobile.settings.discoverSections.footer'),
        rows: movableFormRows(t, input.movableSections, input.onSectionChange, { key: 'movableSections' }),
      },
      {
        key: 'presets',
        rows: [
          {
            kind: 'button',
            key: 'restoreDefaults',
            label: t('mobile.settings.discoverSections.restoreDefaults'),
            disabled: !input.canRestoreDefaults,
            onPress: input.onRestoreDefaults,
          },
        ],
      },
    ],
  };
}
