import { useTranslation } from 'react-i18next';
import type { StyleProp, TextStyle } from 'react-native';
import type { PickerNoticeKey } from '../../lib/boards/local-only';
import { Text } from '../Text';

/**
 * Why the picker only lists the boards on this phone. "No signal" is only true when the phone is the thing that is
 * down, so offline mode and a Boardsesh outage each get their own line.
 */
export function PickerOfflineNotice({
  noticeKey,
  style,
}: {
  noticeKey: PickerNoticeKey;
  style?: StyleProp<TextStyle>;
}) {
  const { t } = useTranslation('boards');
  // Literal `t()` keys, because the i18n linter rejects a computed one.
  const resolveNotice = () => {
    if (noticeKey === 'pickerNoticeOfflineMode') {
      return t('mobile.offline.pickerNoticeOfflineMode');
    }
    if (noticeKey === 'pickerNoticeUnreachable') {
      return t('mobile.offline.pickerNoticeUnreachable');
    }
    return t('mobile.offline.pickerNotice');
  };
  return (
    <Text variant="subheadline" tone="secondary" style={style}>
      {resolveNotice()}
    </Text>
  );
}
