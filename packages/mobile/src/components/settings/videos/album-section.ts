import type { MoreSection } from '../../MoreForm.types';
import type { SettingsTranslate } from '../root/settings-pages';

/**
 * - `paused`: on, while the phone doesn't let us see all photos any more.
 * - `needsAll`: they tried to turn it on, and didn't give access to all of them.
 * - `blocked`: somebody else manages the access, so Settings can't help.
 */
export type AlbumTrouble = 'failed' | 'paused' | 'needsAll' | 'blocked';
export type AlbumState = {
  isOn: boolean;
  trouble: AlbumTrouble | null;
  busy: boolean;
  onChange: (isOn: boolean) => void;
  onOpenSettings: () => void;
};

/** Until the phone has read whether there is one. As tall as the switch, so nothing under it moves. */
export const buildAlbumLoading = (t: SettingsTranslate): MoreSection => ({
  key: 'album',
  footer: t('video:album.note'),
  rows: [{ kind: 'value', key: 'albumLoading', label: t('video:album.title'), busy: true }],
});

/** Settings › Videos, on an iPhone or iPad: an album in their photos with all of their linked videos. */
export function buildAlbumSection(t: SettingsTranslate, state: AlbumState): MoreSection {
  const { isOn, trouble, busy, onChange, onOpenSettings } = state;
  const says = {
    failed: t('video:album.failed'),
    paused: t('video:album.paused'),
    needsAll: t('video:album.needsAll'),
    blocked: t('video:linked.photosBlocked'),
  };
  const canFix = trouble === 'paused' || trouble === 'needsAll';
  return {
    key: 'album',
    footer: t('video:album.note'),
    rows: [
      {
        kind: 'toggle',
        key: 'album',
        label: t('video:album.title'),
        subtitle: trouble ? says[trouble] : undefined,
        value: isOn,
        disabled: busy,
        onValueChange: onChange,
      },
      ...(canFix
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
