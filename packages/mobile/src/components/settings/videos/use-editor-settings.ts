import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { hapticSelection } from '../../../lib/haptics';
import { trackSettingChanged } from '../../../lib/settings-analytics';
import { EDITOR_TABS, editorTabsStore } from '../../../lib/video-edit/editor-tabs';
import { canDrawOnVideo } from '../../../lib/video-edit/exporter';
import { sanitiseFirstSticker, FIRST_STICKERS } from '../../../lib/video-edit/first-sticker';
import { useSetting } from '../../../settings';
import type { MoreSection } from '../../MoreForm.types';
import { useArrangedRows } from '../../section-layout/use-arranged-rows';
import { usePartNames } from '../../video-editor/use-part-names';

const ANALYTICS_PAGE = 'videos';

/** Settings › Videos: the sticker a video starts with, and the editor's tabs. */
export function useEditorSettings(): MoreSection[] {
  const { t } = useTranslation('common');
  const names = usePartNames();
  const [canDraw] = useState(canDrawOnVideo);
  const [stored, setFirstSticker] = useSetting('videoFirstSticker');
  const firstSticker = sanitiseFirstSticker(stored);

  const tabRows = useArrangedRows({
    store: editorTabsStore,
    spec: EDITOR_TABS,
    names,
    page: ANALYTICS_PAGE,
    name: 'editorTab',
    restoreKey: 'restoreEditorTabs',
    testID: 'editor-tabs',
  });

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
        rows: tabRows,
      },
    ];
  }, [t, firstSticker, pickFirst, canDraw, tabRows]);
}
