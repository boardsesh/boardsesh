import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import type { PickerNoticeKey } from '../../../lib/boards/local-only';
import { spacing } from '../../../theme/tokens';
import { EmptyState } from '../../EmptyState';
import { TextAction } from '../../TextAction';
import type { SwitcherNote } from './use-home-board-switcher';

/** Why the list is short, and what to do about it. */
export function SwitcherNoteRow({
  note,
  onSignIn,
  onRetry,
}: {
  note: SwitcherNote;
  onSignIn: () => void;
  onRetry: () => void;
}) {
  const { t } = useTranslation('feed');
  const { t: tBoards } = useTranslation('boards');
  const downloadedNotice = (notice: PickerNoticeKey) => {
    switch (notice) {
      case 'pickerNotice':
        return tBoards('mobile.offline.pickerNotice');
      case 'pickerNoticeOfflineMode':
        return tBoards('mobile.offline.pickerNoticeOfflineMode');
      case 'pickerNoticeUnreachable':
        return tBoards('mobile.offline.pickerNoticeUnreachable');
    }
  };
  const renderNote = () => {
    switch (note.kind) {
      case 'signedOut':
        return (
          <EmptyState
            size="quiet"
            title={tBoards('mobile.signInTitle')}
            actions={<TextAction label={tBoards('mobile.signInCta')} onPress={onSignIn} />}
          />
        );
      case 'failed':
        return (
          <EmptyState
            size="quiet"
            title={tBoards('mobile.errorTitle')}
            actions={<TextAction label={tBoards('mobile.errorRetry')} onPress={onRetry} />}
          />
        );
      case 'offline':
        return <EmptyState size="quiet" title={t('mobile.home.boardSwitcher.offline')} />;
      case 'downloaded':
        return <EmptyState size="quiet" title={downloadedNotice(note.notice)} />;
      case 'onlyOne':
        return <EmptyState size="quiet" title={t('mobile.home.boardSwitcher.onlyOne')} />;
    }
  };
  return (
    <View style={styles.note} testID={`home-board-switcher-note-${note.kind}`}>
      {renderNote()}
    </View>
  );
}

const styles = StyleSheet.create({
  note: {
    marginTop: spacing[3],
  },
});
