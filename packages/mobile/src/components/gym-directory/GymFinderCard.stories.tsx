import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { GYM_FINDER_COPY, copy as copyRef } from '@boardsesh/gym-finder';
import type { StoryModule } from '../../dev/stories/types';
import { STORY_GYMS, STORY_LONDON } from '../../dev/fixtures/gym-map';
import { useGymFinderCopy } from '../../lib/gym-map/use-gym-finder-copy';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { GymBrowseRow } from './GymBrowseRow';
import { GymMap, type GymMapMarker } from './GymMap';
import { GymSearchInput } from './GymSearchInput';
import type { FinderGym, GymListRow } from './gym-list-rows';
import { MapCardList } from './MapCardList';
import { WallFinderFilterChips } from './WallFinderFilterChips';

// The board picker's in-sheet gym map with `gym-finder-v2` (#8961, pick B1):
// search, chips, the large map card with ⌖ and Expand, then the rows. The
// container (GymFinderCardScreen) needs queries; this composes its views.

const LONDON_GYMS = STORY_GYMS.filter((gym) => gym.locality?.endsWith('London') === true).slice(0, 8);
const MARKERS: GymMapMarker[] = LONDON_GYMS.map((gym) => ({
  id: gym.slug,
  latitude: gym.lat,
  longitude: gym.lng,
  name: gym.name,
}));
const ROWS: GymListRow[] = LONDON_GYMS.map((gym, index) => ({
  kind: 'gym',
  key: gym.slug,
  gym: {
    uuid: gym.slug,
    slug: gym.slug,
    name: gym.name,
    address: gym.locality,
    latitude: gym.lat,
    longitude: gym.lng,
    boardTypes: gym.boardTypes,
  } as unknown as FinderGym,
  subtitle: gym.locality,
  distance: `${(1.2 + index * 0.9).toFixed(1)} km`,
  expanded: false,
  selected: false,
  boards: [],
  boardsPending: false,
  detail: null,
}));
const NO_IDS: number[] = [];
const noop = () => {};
const rowKey = (row: GymListRow) => row.key;

function PickerCardStory() {
  const { systemColors } = useTheme();
  const insets = useSafeAreaInsets();
  const finderCopy = useGymFinderCopy();
  const { t } = useTranslation('boards');
  const [pageHeight, setPageHeight] = useState(0);
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const measured = Math.round(event.nativeEvent.layout.height);
    setPageHeight((previous) => (previous === measured ? previous : measured));
  }, []);
  const map = useMemo(
    () => (
      <GymMap
        center={{ latitude: STORY_LONDON.lat, longitude: STORY_LONDON.lng }}
        zoom={11}
        markers={MARKERS}
        style={StyleSheet.absoluteFill}
      />
    ),
    [],
  );
  const renderRow = useCallback(
    ({ item }: { item: GymListRow }) => (
      <View style={styles.gutter}>
        <GymBrowseRow
          row={item}
          noBoardsLabel={t('mobile.gyms.noBoards')}
          onPressGym={noop}
          onActivateBoard={noop}
          onEditGym={noop}
          onEditBoard={noop}
          onClaimGym={noop}
          onOpenGym={noop}
        />
      </View>
    ),
    [],
  );
  return (
    <View
      style={[styles.page, { paddingTop: insets.top, backgroundColor: systemColors.groupedBackground }]}
      onLayout={onLayout}
    >
      <View style={styles.header}>
        <GymSearchInput
          text=""
          label={t('mobile.gyms.searchPlaceholder')}
          selectTextOnFocus={false}
          busy={false}
          showClear={false}
          clearLabel={t('mobile.gyms.clearSearch')}
          onChangeText={noop}
          onSubmit={noop}
          onFocus={noop}
          onBlur={noop}
          onClear={noop}
        />
        <WallFinderFilterChips
          selected={['kilter']}
          onToggle={noop}
          multiBoardTypeOnly={false}
          onToggleMultiBoardType={noop}
          multiBoardLabel={t('mobile.gyms.multiBoardChip')}
          layoutOptions={[]}
          selectedLayoutIds={NO_IDS}
          onToggleLayout={noop}
          sizeOptions={[]}
          selectedSizeIds={NO_IDS}
          onToggleSize={noop}
          onClear={noop}
        />
      </View>
      <MapCardList
        data={ROWS}
        renderItem={renderRow}
        keyExtractor={rowKey}
        map={map}
        mapAvailable
        cardSize="large"
        cardBasisHeight={pageHeight > 0 ? pageHeight : undefined}
        onLocate={noop}
        locateLabel={finderCopy.render(copyRef(GYM_FINDER_COPY.map.locate))}
        onExpand={noop}
        expandLabel={finderCopy.render(copyRef(GYM_FINDER_COPY.map.expand))}
      />
    </View>
  );
}

const stories: StoryModule = {
  title: 'Gym finder card (picker)',
  stories: {
    'picker-v2': {
      name: 'Picker map card, gym-finder-v2',
      layout: 'fullscreen',
      render: () => <PickerCardStory />,
    },
  },
};
export default stories;

const styles = StyleSheet.create({
  page: { flex: 1 },
  header: { paddingHorizontal: spacing[4], paddingTop: spacing[2], paddingBottom: spacing[2], gap: spacing[2] },
  gutter: { paddingHorizontal: spacing[4] },
});
