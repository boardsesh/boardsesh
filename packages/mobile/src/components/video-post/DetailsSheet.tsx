import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { spacing } from '../../theme/tokens';
import { ModalSheet } from '../ModalSheet';
import { SheetTopBar } from '../SheetTopBar';
import type { PlaceOnDetails } from './SendDetails';
import type { AudienceSaves } from './use-audience-saves';

export type DetailsSheetProps = {
  /** Of the row that opened it. */
  sends: readonly { id: string; name: string; still: ReactNode; place: PlaceOnDetails }[];
  /** A new one each time it opens. */
  opening: object;
  visible: boolean;
  /** Log audience changes keep saving after the sheet closes. */
  saves: AudienceSaves;
  onEdited: (ids: readonly string[]) => void;
  onClose: () => void;
  onFullyDismissed: () => void;
};

type FrameProps = Pick<DetailsSheetProps, 'visible' | 'onClose' | 'onFullyDismissed'> & {
  title: string;
  strip: ReactNode;
  children: ReactNode;
};
/** The sheet behind a row of the details. A tap in it counts at once, for every send that is ticked. */
export function DetailsSheet({ title, strip, visible, onClose, onFullyDismissed, children }: FrameProps) {
  return (
    <ModalSheet
      visible={visible}
      // As tall as what there is to pick, up to the large height.
      enableDynamicSizing
      androidContentSized
      onDisplaced={onClose}
      onClose={onClose}
      onRequestClose={onClose}
      onFullyDismissed={onFullyDismissed}
      scrollable
      header={
        <>
          <SheetTopBar title={title} leading={{ kind: 'close', onPress: onClose }} />
          {strip}
        </>
      }
    >
      <View style={styles.body}>{children}</View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: spacing[4], paddingTop: spacing[3], paddingBottom: spacing[6], gap: spacing[4] },
});
