import type { MoreSection } from '../../MoreForm.types';
import type { SettingsTranslate } from '../root/settings-pages';

/** Settings › Videos: how much room videos take on this phone, and the way to what can be freed. */
export function buildStorageSection(t: SettingsTranslate, state: { size: string; onOpen: () => void }): MoreSection {
  return {
    key: 'storage',
    rows: [
      {
        kind: 'nav',
        key: 'storage',
        label: t('common:mobile.settings.storage.title'),
        value: state.size,
        onPress: state.onOpen,
      },
    ],
  };
}

/** Settings › Videos: the buttons beside a video have a page of their own. */
export function buildRailLinkSection(t: SettingsTranslate, onOpen: () => void): MoreSection {
  return {
    key: 'rail',
    rows: [{ kind: 'nav', key: 'rail', label: t('video:settings.rail'), onPress: onOpen }],
  };
}
