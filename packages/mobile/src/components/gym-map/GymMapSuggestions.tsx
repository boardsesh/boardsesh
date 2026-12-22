import { memo, useCallback } from 'react';
import { ScrollView, View } from 'react-native';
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
import { SearchSuggestionRow, searchSuggestionStyles } from '../gym-directory/SearchSuggestionRow';

/** Your gyms listed under an empty field at most, like the recents. */
export const MAX_YOUR_GYMS = 5;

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

/**
 * The list under the gym map's search field (verdict §2.3). Typing: gyms and
 * towns in one ranked list, row 1 first (Enter opens it). An empty field:
 * Gyms near me, then Recent, then Your gyms. Nothing at all when a typed
 * search matched nothing: the panel's state line says why.
 */
export const GymMapSuggestions = memo(function GymMapSuggestions({
  query,
  suggestions,
  recents,
  yourGyms,
  units,
  copy,
  maxHeight,
  onPick,
  onPickRecent,
  onPickGym,
  onNearMe,
}: GymMapSuggestionsProps) {
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  const typing = query.length > 0;
  if (typing && suggestions.length === 0) {
    return null;
  }
  const hasPlaces = suggestions.some((suggestion) => suggestion.kind === 'place');
  const sectionTitle = (key: typeof GYM_FINDER_COPY.search.recent | typeof GYM_FINDER_COPY.search.yourGyms) => (
    <Text variant="footnote" tone="secondary" style={searchSuggestionStyles.sectionTitle}>
      {copy.render(copyRef(key))}
    </Text>
  );
  return (
    <View
      style={[
        searchSuggestionStyles.panel,
        { backgroundColor: systemColors.background, borderColor: systemColors.separator },
      ]}
      testID="gym-map-suggestions"
    >
      {/* A tap on a row lands while the keyboard is up. */}
      <ScrollView style={{ maxHeight }} keyboardShouldPersistTaps="handled">
        {typing ? (
          suggestions.map((suggestion) =>
            suggestion.kind === 'gym' ? (
              <PickRow
                key={suggestion.key}
                value={suggestion}
                onPick={onPick}
                icon="gym"
                title={suggestion.gym.name}
                testID={`gym-map-suggestion-${suggestion.key}`}
                detail={distanceDetail(suggestion.distanceMeters, suggestion.gym, units, copy)}
              />
            ) : (
              <PickRow
                key={suggestion.key}
                value={suggestion}
                onPick={onPick}
                icon="location"
                title={placeSuggestionLabel(suggestion.place)}
                testID={`gym-map-suggestion-${suggestion.key}`}
              />
            ),
          )
        ) : (
          <>
            <SearchSuggestionRow
              icon="location.fill"
              title={copy.render(copyRef(GYM_FINDER_COPY.search.nearMe))}
              onPress={onNearMe}
              testID="gym-map-search-near-me"
            />
            {recents.length > 0 ? sectionTitle(GYM_FINDER_COPY.search.recent) : null}
            {recents.map((recent) => (
              <PickRow
                key={gymSearchRecentKey(recent)}
                value={recent}
                onPick={onPickRecent}
                icon="clock"
                title={recent.kind === 'gym' ? recent.name : recent.label}
                testID={`gym-map-recent-${gymSearchRecentKey(recent)}`}
              />
            ))}
            {yourGyms.length > 0 ? sectionTitle(GYM_FINDER_COPY.search.yourGyms) : null}
            {yourGyms.slice(0, MAX_YOUR_GYMS).map((gym) => (
              <PickRow
                key={gym.slug}
                value={gym}
                onPick={onPickGym}
                icon="gym"
                title={gym.name}
                detail={gym.locality}
                testID={`gym-map-your-gym-${gym.slug}`}
              />
            ))}
          </>
        )}
        {hasPlaces ? (
          <Text variant="caption2" tone="secondary" style={searchSuggestionStyles.attribution}>
            {t('mobile.gyms.placesAttribution')}
          </Text>
        ) : null}
      </ScrollView>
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
