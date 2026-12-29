import type { ReactNode } from 'react';
import type { MoreFormModel, MoreToggleRow } from '../../MoreForm.types';
import type { ClimbRowDisplay, ClimbRowFieldId, ClimbRowPresetId } from '../../../lib/climb-row-display';
import type { ClimbListLayoutPreference } from '../../climb-list-thumbnail-metrics';

type Translation = (key: string, options?: Record<string, unknown>) => string;
export function climbRowPresetLabel(preset: ClimbRowPresetId | 'custom', t: Translation): string {
  return t(`mobile.settings.climbList.presets.${preset}`);
}
export function buildClimbListSettingsModel(input: {
  display: ClimbRowDisplay;
  setField: (field: ClimbRowFieldId, enabled: boolean) => void;
  t: Translation;
  preview: ReactNode;
  previewHeight: number;
  /**
   * The One column / Two columns choice. `null` on a device that can never draw
   * two columns (every iPhone, the Duo included), where the section is left out.
   */
  layout: { value: ClimbListLayoutPreference; onChange: (value: ClimbListLayoutPreference) => void } | null;
  /**
   * Climbs as the tab bar's search tab (`useClimbsTabBarSearch`). Off, the bar is
   * the one from before #8261. `null` where the bar has no search tab (iOS 18 and
   * 26.0, iPad, Material, Android): no section at all.
   */
  tabBarSearch: { enabled: boolean; onChange: (enabled: boolean) => void } | null;
  /** The board and gym line above the list (`ClimbsPlaceRow`). */
  placeRow: { enabled: boolean; onChange: (enabled: boolean) => void };
  /** The Climb later shelf above the list (#6002). `null` for a climber who has no such list: signed out. */
  climbLaterShelf: { enabled: boolean; onChange: (enabled: boolean) => void } | null;
}): MoreFormModel {
  const { display, setField, t, layout, tabBarSearch, placeRow, climbLaterShelf } = input;
  const toggle = (field: ClimbRowFieldId, label: string, subtitle?: string): MoreToggleRow => ({
    kind: 'toggle',
    key: field,
    label,
    subtitle,
    value: display[field],
    onValueChange: (enabled) => setField(field, enabled),
  });
  return {
    sections: [
      {
        key: 'preview',
        footer: t('mobile.settings.climbList.previewFooter'),
        rows: [
          {
            kind: 'custom',
            key: 'climbRowPreview',
            content: input.preview,
            height: input.previewHeight,
            fullBleed: true,
          },
        ],
      },
      ...(layout === null
        ? []
        : [
            {
              key: 'layout',
              title: t('mobile.settings.climbList.layout.title'),
              footer: t('mobile.settings.climbList.layout.footer'),
              rows: [
                {
                  kind: 'segmented' as const,
                  // No label of its own: the section title already names it, and
                  // VoiceOver would read it twice.
                  key: 'climbListLayout',
                  options: [
                    { key: 'one', label: t('mobile.settings.climbList.layout.one') },
                    { key: 'two', label: t('mobile.settings.climbList.layout.two') },
                  ],
                  selectedKey: layout.value,
                  onSelect: (key: string) => layout.onChange(key === 'one' ? 'one' : 'two'),
                },
              ],
            },
          ]),
      {
        key: 'picture',
        title: t('mobile.settings.climbList.picture'),
        rows: [toggle('thumbnail', t('mobile.settings.climbList.fields.thumbnail'))],
      },
      {
        key: 'underName',
        title: t('mobile.settings.climbList.underName'),
        footer: t('mobile.settings.climbList.gradeFooter'),
        rows: [
          toggle('communityGrade', t('mobile.settings.climbList.fields.communityGrade')),
          toggle('sends', t('mobile.settings.climbList.fields.sends')),
          toggle('rating', t('mobile.settings.climbList.fields.rating')),
          toggle('setter', t('mobile.settings.climbList.fields.setter')),
        ],
      },
      {
        key: 'yourClimbing',
        title: t('mobile.settings.climbList.yourClimbing'),
        footer: t('mobile.settings.climbList.personalFooter'),
        rows: [
          toggle('sentMark', t('mobile.settings.climbList.fields.sentMark')),
          toggle('progress', t('mobile.settings.climbList.fields.progress')),
          toggle(
            'playlistTags',
            t('mobile.settings.climbList.fields.playlistTags'),
            t('mobile.settings.climbList.playlistTagsDescription'),
          ),
        ],
      },
      {
        key: 'actions',
        title: t('mobile.settings.climbList.actions'),
        rows: [
          toggle(
            'quickActions',
            t('mobile.settings.climbList.fields.quickActions'),
            t('mobile.settings.climbList.quickActionsDescription'),
          ),
        ],
      },
      {
        key: 'placeRow',
        rows: [
          {
            kind: 'toggle',
            key: 'climbsPlaceRow',
            label: t('mobile.settings.climbList.placeRow.title'),
            subtitle: t('mobile.settings.climbList.placeRow.description'),
            value: placeRow.enabled,
            onValueChange: placeRow.onChange,
          },
        ],
      },
      ...(climbLaterShelf === null
        ? []
        : [
            {
              key: 'climbLater',
              rows: [
                {
                  kind: 'toggle' as const,
                  key: 'climbLaterShelf',
                  label: t('climbLater.shelf.show'),
                  subtitle: t('climbLater.shelf.showDescription'),
                  value: climbLaterShelf.enabled,
                  onValueChange: climbLaterShelf.onChange,
                },
              ],
            },
          ]),
      ...(tabBarSearch === null
        ? []
        : [
            {
              key: 'tabBar',
              title: t('mobile.settings.tabBarSearch.sectionTitle'),
              footer: t('mobile.settings.tabBarSearch.footer'),
              rows: [
                {
                  kind: 'toggle' as const,
                  key: 'climbsTabBarSearch',
                  label: t('mobile.settings.tabBarSearch.title'),
                  value: tabBarSearch.enabled,
                  onValueChange: tabBarSearch.onChange,
                },
              ],
            },
          ]),
    ],
  };
}
