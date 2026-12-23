import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { FlashList, type FlashListRef, type ListRenderItemInfo } from '@shopify/flash-list';
import { useTranslation } from 'react-i18next';
import {
  distanceCopy,
  formatDistance,
  GYM_FINDER_COPY,
  copy as copyRef,
  type DistanceUnits,
  type FinderGym,
  type SearchSuggestion,
} from '@boardsesh/gym-finder';
import { placeSuggestionLabel } from '@boardsesh/gym-filters';
import { Text } from '../Text';
import { useTheme } from '../../providers/theme-provider';
import type { GymFinderCopy } from '../../lib/gym-map/use-gym-finder-copy';
import { gymSearchRecentKey, type GymSearchRecent } from '../../lib/gym-map/gym-search-recents';
import {
  estimatedSuggestionsHeight,
  gymMapSuggestionItems,
  type GymMapSuggestionItem,
} from '../../lib/gym-map/gym-map-suggestion-items';
import { SearchSuggestionRow, searchSuggestionStyles } from '../gym-directory/SearchSuggestionRow';

/** The cap without a measured one (a story, or before the field has laid out): about six rows. */
const DEFAULT_MAX_HEIGHT = 300;
/**
 * FlashList 2 keeps the row that was on top in place when the data changes, so
 * a new first row (the Enter target) landed above the list's top edge, half
 * under the field (a06). New results start at their first row instead.
 */
const START_AT_FIRST_ROW = { disabled: true } as const;

export type GymMapSuggestionsProps = {
  /** The typed search; empty shows Gyms near me, Recent and Your gyms. */
  query: string;
  suggestions: readonly SearchSuggestion<FinderGym>[];
  recents: readonly GymSearchRecent[];
  yourGyms: readonly FinderGym[];
  units: DistanceUnits;
  copy: GymFinderCopy;
  /** How tall the list may grow before it scrolls: it stops above the keyboard. */
  maxHeight?: number;
  onPick: (suggestion: SearchSuggestion<FinderGym>) => void;
  onPickRecent: (recent: GymSearchRecent) => void;
  onPickGym: (gym: FinderGym) => void;
  onNearMe: () => void;
};

function distanceDetail(meters: number | null, gym: FinderGym, units: DistanceUnits, copy: GymFinderCopy) {
  const formatted =
    meters === null ? null : formatDistance(meters, units, copy.locale, { approximate: gym.approximate });
  return [gym.locality, formatted ? copy.render(distanceCopy(formatted)) : null].filter(Boolean).join(' · ') || null;
}

const itemKey = (item: GymMapSuggestionItem) => item.key;
const itemType = (item: GymMapSuggestionItem) => item.kind;

/**
 * The list under the gym map's search field (verdict §2.3), rows from
 * `gymMapSuggestionItems`. It sizes to its rows up to `maxHeight`, then
 * scrolls. Nothing at all when a typed search matched nothing: the panel's
 * state line says why.
 */
export const GymMapSuggestions = memo(function GymMapSuggestions({
  query,
  suggestions,
  recents,
  yourGyms,
  units,
  copy,
  maxHeight = DEFAULT_MAX_HEIGHT,
  onPick,
  onPickRecent,
  onPickGym,
  onNearMe,
}: GymMapSuggestionsProps) {
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  const items = useMemo(
    () => gymMapSuggestionItems({ query, suggestions, recents, yourGyms }),
    [query, suggestions, recents, yourGyms],
  );
  const hasPlaces = suggestions.some((suggestion) => suggestion.kind === 'place');
  // The rows' real height once the list has laid them out; an estimate until then.
  const [contentHeight, setContentHeight] = useState<number | null>(null);
  const onContentSizeChange = useCallback((_width: number, height: number) => setContentHeight(height), []);
  const listRef = useRef<FlashListRef<GymMapSuggestionItem>>(null);
  useEffect(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [items]);

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<GymMapSuggestionItem>) => {
      switch (item.kind) {
        case 'suggestion': {
          const { suggestion } = item;
          return suggestion.kind === 'gym' ? (
            <PickRow
              value={suggestion}
              onPick={onPick}
              icon="gym"
              title={suggestion.gym.name}
              testID={`gym-map-suggestion-${suggestion.key}`}
              detail={distanceDetail(suggestion.distanceMeters, suggestion.gym, units, copy)}
            />
          ) : (
            <PickRow
              value={suggestion}
              onPick={onPick}
              icon="location"
              title={placeSuggestionLabel(suggestion.place)}
              testID={`gym-map-suggestion-${suggestion.key}`}
            />
          );
        }
        case 'nearMe':
          return (
            <SearchSuggestionRow
              icon="location.fill"
              title={copy.render(copyRef(GYM_FINDER_COPY.search.nearMe))}
              onPress={onNearMe}
              testID="gym-map-search-near-me"
            />
          );
        case 'section':
          return (
            <Text variant="footnote" tone="secondary" style={searchSuggestionStyles.sectionTitle}>
              {copy.render(
                copyRef(item.section === 'recent' ? GYM_FINDER_COPY.search.recent : GYM_FINDER_COPY.search.yourGyms),
              )}
            </Text>
          );
        case 'recent':
          return (
            <PickRow
              value={item.recent}
              onPick={onPickRecent}
              icon="clock"
              title={item.recent.kind === 'gym' ? item.recent.name : item.recent.label}
              testID={`gym-map-recent-${gymSearchRecentKey(item.recent)}`}
            />
          );
        case 'yourGym':
          return (
            <PickRow
              value={item.gym}
              onPick={onPickGym}
              icon="gym"
              title={item.gym.name}
              detail={item.gym.locality}
              testID={`gym-map-your-gym-${item.gym.slug}`}
            />
          );
      }
    },
    [onPick, onPickRecent, onPickGym, onNearMe, units, copy],
  );

  if (items.length === 0) {
    return null;
  }
  const height = Math.min(maxHeight, contentHeight ?? estimatedSuggestionsHeight(items, hasPlaces));
  return (
    <View
      style={[
        searchSuggestionStyles.panel,
        { height, backgroundColor: systemColors.background, borderColor: systemColors.separator },
      ]}
      testID="gym-map-suggestions"
    >
      <FlashList
        ref={listRef}
        data={items}
        maintainVisibleContentPosition={START_AT_FIRST_ROW}
        renderItem={renderItem}
        keyExtractor={itemKey}
        getItemType={itemType}
        // A tap on a row lands while the keyboard is up.
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={onContentSizeChange}
        ListFooterComponent={
          hasPlaces ? (
            <Text variant="caption2" tone="secondary" style={searchSuggestionStyles.attribution}>
              {t('mobile.gyms.placesAttribution')}
            </Text>
          ) : null
        }
      />
    </View>
  );
});

type PickRowProps<Value> = {
  value: Value;
  onPick: (value: Value) => void;
  icon: 'gym' | 'location' | 'clock';
  title: string;
  detail?: string | null;
  testID?: string;
};

/** A row that hands its own value back, so the list passes one stable handler per kind. */
function PickRowComponent<Value>({ value, onPick, icon, title, detail, testID }: PickRowProps<Value>) {
  const onPress = useCallback(() => onPick(value), [onPick, value]);
  return <SearchSuggestionRow icon={icon} title={title} detail={detail} onPress={onPress} testID={testID} />;
}

const PickRow = memo(PickRowComponent) as typeof PickRowComponent;
