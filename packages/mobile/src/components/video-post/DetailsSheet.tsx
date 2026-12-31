import { Fragment } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '../../theme/tokens';
import { useClimbName } from '../attempts/use-climb-name';
import { BoardOptions } from '../climb-videos/BoardOptions';
import { ModalSheet } from '../ModalSheet';
import { SectionHeader } from '../SectionHeader';
import { LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { SheetTopBar } from '../SheetTopBar';
import { AudienceChoice } from './AudienceChoice';
import type { PlaceOnDetails } from './SendDetails';

type DetailsSheetProps = {
  kind: 'watchers' | 'board';
  sends: readonly { id: string; name: string; place: PlaceOnDetails }[];
  visible: boolean;
  onEdited: () => void;
  onClose: () => void;
  onFullyDismissed: () => void;
};

/** Who can watch, or which board. A tap counts at once, for every send of the row that opened this. */
export default function DetailsSheet({ kind, sends, visible, onEdited, onClose, onFullyDismissed }: DetailsSheetProps) {
  const { t } = useTranslation('video');
  const nameOf = useClimbName();
  const title = kind === 'board' ? t('place.which') : t('yours.whoWatches');
  const first = sends.find(({ place }) => place.boards)?.place;
  // Every send has a log of its own, and that is what says who can watch.
  const withPicker = sends.filter(({ place }) => place.picker);
  return (
    <ModalSheet
      visible={visible}
      snapPoints={LARGE_SNAP_POINTS}
      androidContentSized
      onDisplaced={onClose}
      onClose={onClose}
      onRequestClose={onClose}
      onFullyDismissed={onFullyDismissed}
      scrollable
      header={<SheetTopBar title={title} leading={{ kind: 'close', onPress: onClose }} />}
    >
      <View style={styles.body}>
        {kind === 'watchers'
          ? withPicker.map(({ id, name, place }) => (
              <Fragment key={id}>
                {withPicker.length > 1 ? <SectionHeader title={nameOf(name)} /> : null}
                <AudienceChoice picker={place.picker} disabled={false} />
              </Fragment>
            ))
          : null}
        {kind === 'board' && first?.boards ? (
          <BoardOptions
            boardName={first.boardName}
            layoutId={first.layoutId}
            {...first.boards}
            onPick={(uuid) => {
              onEdited();
              sends.forEach(({ place }) => place.boards?.onPick(uuid));
            }}
            onPickSize={(wallSizeId) => {
              onEdited();
              sends.forEach(({ place }) => place.boards?.onPickSize(wallSizeId));
            }}
          />
        ) : null}
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: spacing[4], paddingTop: spacing[3], paddingBottom: spacing[6], gap: spacing[4] },
});
