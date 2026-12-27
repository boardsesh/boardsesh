import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { hapticSelection } from '../../../lib/haptics';
import { trackSettingChanged } from '../../../lib/settings-analytics';
import { useSetting } from '../../../settings';
import type { MoreSection } from '../../MoreForm.types';

/** Settings › Videos › Buttons beside a video: all five speeds on a video at all times, or one button that opens them. */
export function useSpeedSettings(): MoreSection {
  const { t } = useTranslation('common');
  const [isOn, setOn] = useSetting('videoAllSpeeds');
  const onChange = useCallback(
    (next: boolean) => {
      hapticSelection();
      trackSettingChanged('videos', 'videoAllSpeeds', next);
      setOn(next);
    },
    [setOn],
  );
  return useMemo(
    () => ({
      key: 'videoSpeeds',
      footer: t('video:settings.allSpeedsFooter'),
      rows: [
        {
          kind: 'toggle',
          key: 'videoAllSpeeds',
          label: t('video:settings.allSpeeds'),
          value: isOn,
          onValueChange: onChange,
        },
      ],
    }),
    [t, isOn, onChange],
  );
}
