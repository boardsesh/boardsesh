import { memo, useCallback, useMemo, type ComponentType, type ReactElement } from 'react';
import { StyleSheet, View, type FlatListProps } from 'react-native';
import { useTranslation } from 'react-i18next';
import { BottomSheetFlatList } from '@expo/ui/community/bottom-sheet';
import { useWindowBottomInset } from '../../hooks/use-window-bottom-inset';
import { hapticLight } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ArtRow } from '../ArtRow';
import type { DiscoveryBoardItem } from '../board-discovery/BoardDiscoveryCardView';
import { DiscoveryBoardArt } from '../board-discovery/DiscoveryBoardArt';
import { InsetGroupedCell } from '../gym-page/InsetGroupedCell';
import { groupedCellPosition, type GroupedCellPosition } from '../gym-page/gym-page-view-model';
import { Icon } from '../Icon';
import { Text } from '../Text';

/** `reception`, or the uuid of a board. */
export type BeaconPlace = string;
export const RECEPTION: BeaconPlace = 'reception';

type PlaceRow = { place: BeaconPlace; board: DiscoveryBoardItem | null };
const PlaceList = BottomSheetFlatList as ComponentType<FlatListProps<PlaceRow>>;
const placeKey = (row: PlaceRow) => row.place;

/** Where a device stands: at reception, or by one of the gym's boards. */
export const BeaconPlaceStep = memo(function BeaconPlaceStep({
  boards,
  chosen,
  onChoose,
  isCommon,
  header,
}: {
  /** The boards climbers can see at this gym. `key` is the board's uuid. */
  boards: readonly DiscoveryBoardItem[];
  chosen: BeaconPlace | null;
  onChoose: (place: BeaconPlace) => void;
  /** Other devices can broadcast the same, so the person adding it should know it is not enough alone. */
  isCommon: boolean;
  header?: ReactElement | null;
}) {
  const { t } = useTranslation('boards');
  const bottomInset = useWindowBottomInset();
  const rows = useMemo<PlaceRow[]>(
    () => [{ place: RECEPTION, board: null }, ...boards.map((board) => ({ place: board.key, board }))],
    [boards],
  );
  const renderPlace = useCallback<NonNullable<FlatListProps<PlaceRow>['renderItem']>>(
    ({ item, index }) => (
      <PlaceChoiceRow
        row={item}
        position={groupedCellPosition(index, rows.length)}
        isChosen={item.place === chosen}
        onChoose={onChoose}
      />
    ),
    // `rows` is the data itself; its count decides each row's corners.
    [rows, chosen, onChoose],
  );
  const content = useMemo(() => ({ paddingBottom: bottomInset + spacing[4] }), [bottomInset]);
  return (
    <PlaceList
      style={styles.list}
      contentContainerStyle={content}
      data={rows}
      extraData={chosen}
      keyExtractor={placeKey}
      renderItem={renderPlace}
      ListHeaderComponent={
        <View style={styles.header}>
          {header}
          <Text variant="subheadline" tone="secondary">
            {t('mobile.gymBeacons.place.hint')}
          </Text>
        </View>
      }
      ListFooterComponent={
        isCommon ? (
          <Text variant="footnote" tone="secondary" style={styles.footer}>
            {t('mobile.gymBeacons.common')}
          </Text>
        ) : undefined
      }
    />
  );
});

const PlaceChoiceRow = memo(function PlaceChoiceRow({
  row: { place, board },
  position,
  isChosen,
  onChoose,
}: {
  row: PlaceRow;
  position: GroupedCellPosition;
  isChosen: boolean;
  onChoose: (place: BeaconPlace) => void;
}) {
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  const art = useMemo(
    () =>
      board ? (
        <DiscoveryBoardArt item={board} size="compact" />
      ) : (
        <Icon name="location" size={22} color={systemColors.secondaryLabel} />
      ),
    [board, systemColors.secondaryLabel],
  );
  const choose = useCallback(() => {
    hapticLight();
    onChoose(place);
  }, [onChoose, place]);
  return (
    <InsetGroupedCell position={position} separatorInset="compact">
      <ArtRow
        art={art}
        artSize="compact"
        title={board ? board.title : t('mobile.gymBeacons.reception')}
        titleVariant="body"
        subtitle={board?.subtitle ?? undefined}
        accessory="checkmark"
        selected={isChosen}
        onPress={choose}
        testID={`gym-beacon-place-${place}`}
      />
    </InsetGroupedCell>
  );
});

const styles = StyleSheet.create({
  list: { flex: 1 },
  header: { gap: spacing[2], paddingHorizontal: spacing[4], paddingVertical: spacing[3] },
  footer: { paddingHorizontal: spacing[4], paddingTop: spacing[3] },
});
