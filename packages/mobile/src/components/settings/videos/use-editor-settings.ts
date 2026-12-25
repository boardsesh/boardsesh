import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { hapticSelection } from '../../../lib/haptics';
import { canMoveSection, type SectionMoveDirection } from '../../../lib/section-layout';
import { trackSettingChanged } from '../../../lib/settings-analytics';
import {
  EDITOR_TABS,
  editorTabsStore,
  isDefaultEditorTabs,
  useEditorTabs,
  type EditorTab,
} from '../../../lib/video-edit/editor-tabs';
import { canDrawOnVideo } from '../../../lib/video-edit/exporter';
import { sanitiseFirstSticker, FIRST_STICKERS } from '../../../lib/video-edit/first-sticker';
import { useSetting } from '../../../settings';
import type { MoreSection } from '../../MoreForm.types';
import { movableFormRows } from '../../section-layout/section-layout-form-rows';
import { useMovableFormRows } from '../../section-layout/use-movable-form-rows';
import { usePartNames } from '../../video-editor/use-part-names';

const ANALYTICS_PAGE = 'videos';

/** Settings › Videos: the sticker a video starts with, and the editor's tabs. */
export function useEditorSettings(): MoreSection[] {
  const { t } = useTranslation('common');
  const names = usePartNames();
  const layout = useEditorTabs();
  const [canDraw] = useState(canDrawOnVideo);
  const [stored, setFirstSticker] = useSetting('videoFirstSticker');
  const firstSticker = sanitiseFirstSticker(stored);

  const rows = useMemo(
    () => layout.order.map((id) => ({ id, label: names[id], visible: layout.visible[id], movable: true })),
    [layout, names],
  );
  const onVisibleChange = useCallback((tab: EditorTab, visible: boolean) => {
    hapticSelection();
    trackSettingChanged(ANALYTICS_PAGE, `editorTab.${tab}`, visible);
    editorTabsStore.setVisible(tab, visible);
  }, []);
  const onMove = useCallback((tab: EditorTab, direction: SectionMoveDirection): boolean => {
    if (!canMoveSection(EDITOR_TABS, editorTabsStore.getLayout(), tab, direction)) {
      return false;
    }
    trackSettingChanged(ANALYTICS_PAGE, direction === -1 ? 'editorTab.moveUp' : 'editorTab.moveDown', tab);
    editorTabsStore.move(tab, direction);
    return true;
  }, []);
  const tabs = useMovableFormRows({ rows, onVisibleChange, onMove, testID: 'editor-tabs' });

  const pickFirst = useCallback(
    (key: string) => {
      const picked = FIRST_STICKERS.find((known) => known === key);
      if (picked && picked !== firstSticker) {
        hapticSelection();
        trackSettingChanged(ANALYTICS_PAGE, 'videoFirstSticker', picked);
        setFirstSticker(picked);
      }
    },
    [firstSticker, setFirstSticker],
  );
  const isDefault = isDefaultEditorTabs(layout);
  const restoreDefaults = useCallback(() => {
    hapticSelection();
    trackSettingChanged(ANALYTICS_PAGE, 'editorTab.preset', 'default');
    editorTabsStore.restoreDefaults();
  }, []);

  return useMemo<MoreSection[]>(() => {
    const first: MoreSection = {
      key: 'firstSticker',
      footer: t('video:settings.firstStickerFooter'),
      rows: [
        {
          kind: 'select',
          key: 'videoFirstSticker',
          label: t('video:settings.firstSticker'),
          options: [
            { key: 'board', label: t('video:sent.stickerBoard') },
            { key: 'nameGrade', label: t('video:sent.stickerName') },
            { key: 'none', label: t('video:sent.stickerNone') },
          ],
          selectedKey: firstSticker,
          onSelect: pickFirst,
        },
      ],
    };
    // A build that can't draw has two of the five tabs, and nothing worth arranging.
    if (!canDraw) {
      return [first];
    }
    return [
      first,
      {
        key: 'editorTabs',
        title: t('video:settings.editorTabs'),
        footer: t('video:settings.editorTabsFooter'),
        rows: [
          ...movableFormRows(t, tabs, onVisibleChange, { key: 'editorTabRows', keyPrefix: 'editorTab.' }),
          {
            kind: 'button',
            key: 'restoreEditorTabs',
            label: t('mobile.settings.quickFilters.restoreDefaults'),
            disabled: isDefault,
            onPress: restoreDefaults,
          },
        ],
      },
    ];
  }, [t, firstSticker, pickFirst, canDraw, tabs, onVisibleChange, isDefault, restoreDefaults]);
}
