import type { MoreSection } from '../../MoreForm.types';
import type { SettingsTranslate } from '../root/settings-pages';

export type AlbumState = {
  isOn: boolean;
  /** On, while the phone doesn't let us see all photos any more. */
  isPaused: boolean;
  hasFailed: boolean;
  busy: boolean;
  onChange: (isOn: boolean) => void;
  onOpenSettings: () => void;
};

/** Settings › Videos, on an iPhone or iPad: an album in their photos with all of their linked videos. */
export function buildAlbumSection(t: SettingsTranslate, state: AlbumState): MoreSection {
  const { isOn, isPaused, hasFailed, busy, onChange, onOpenSettings } = state;
  const paused = isPaused ? t('video:album.paused') : undefined;
  return {
    key: 'album',
    footer: t('video:album.note'),
    rows: [
      {
        kind: 'toggle',
        key: 'album',
        label: t('video:album.title'),
        subtitle: hasFailed ? t('video:album.failed') : paused,
        value: isOn,
        disabled: busy,
        onValueChange: onChange,
      },
      ...(isPaused
        ? [
            {
              kind: 'button' as const,
              key: 'album-access',
              label: t('video:linked.openSettings'),
              onPress: onOpenSettings,
            },
          ]
        : []),
    ],
  };
}
