import { memo, useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { PlaceSuggestion } from '@boardsesh/shared-schema';
import type { GymFinderGym } from '@boardsesh/graphql/operations';
import { placeSuggestionLabel } from '@boardsesh/gym-filters';
import { Text } from '../Text';
import { usePlaceSuggestions } from '../../lib/use-place-suggestions';
import { useTheme } from '../../providers/theme-provider';
import type { GymSearchFieldProps } from './GymSearchField.types';
import { GymSearchInput } from './GymSearchInput';
import { SearchSuggestionRow, searchSuggestionStyles, suggestionsMaxHeight } from './SearchSuggestionRow';
import { GYM_SUGGESTION_LIMIT, PLACE_SUGGESTION_LIMIT, type GymSuggestion } from './use-gym-name-suggestions';

/** No towns to hand over: one array, so `onSuggestionsChange` only fires on a change. */
const NO_PLACES: readonly PlaceSuggestion[] = [];
const NO_GYMS: readonly GymSuggestion[] = [];
/**
 * The native gym search: a text field whose text the screen applies (a gym
 * name, or a place to geocode on submit), with town suggestions from our
 * gazetteer under it as the climber types, like the browser's. A town works
 * without location permission: picking one hands it to `onSelectPlace`, which
 * moves the map there.
 *
 * The suggestions float over whatever is under the field, so the map and the
 * list don't jump on every lookup. They show only while the field is focused,
 * and close on submit or a pick until the text changes again. A picked town's
 * label is selected when the field is focused, so typing replaces it.
 *
 * `suggestionsPlacement="inline"` floats nothing: the towns go to
 * `onSuggestionsChange` for the screen to list as rows, and stay through a
 * blur (a drag of that list closes the keyboard; the towns stay listed).
 *
 * The gym map also passes `gymSuggestions`: gyms whose name matches, floated
 * above the towns. Then Enter takes the first row shown. At most three of each
 * float, in a list that scrolls above `suggestionsBottom` when given.
 */
export function GymSearchField({
  text,
  hasSelectedPlace,
  isGeocoding,
  placeholder,
  onChangeText,
  onSubmit,
  onSelectPlace,
  gymSuggestions = NO_GYMS,
  onSelectGym,
  onClear,
  onFocusChange,
  suggestionsPlacement = 'overlay',
  onSuggestionsChange,
  suggestionsBottom,
}: GymSearchFieldProps) {
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  const { suggestions } = usePlaceSuggestions(text, hasSelectedPlace);
  const fieldLabel = placeholder ?? t('mobile.gyms.searchPlaceholder');
  const [focused, setFocused] = useState(false);
  // Closed by a submit or a pick, until the climber types again.
  const [closed, setClosed] = useState(false);
  const inline = suggestionsPlacement === 'inline';
  const showSuggestions = (inline || focused) && !closed && suggestions.length > 0;
  const inlineSuggestions = inline && showSuggestions ? suggestions : NO_PLACES;
  // Gyms float only on the gym map (it passes `onSelectGym`), while the field is open.
  const floatsGyms = !inline && focused && !closed && onSelectGym !== undefined;
  const shownGyms = floatsGyms ? gymSuggestions.slice(0, GYM_SUGGESTION_LIMIT) : NO_GYMS;
  const shownPlaces = showSuggestions && !inline ? suggestions.slice(0, PLACE_SUGGESTION_LIMIT) : NO_PLACES;
  // Where the field ends in its parent, so the floating rows stop at the keyboard.
  const [fieldBottom, setFieldBottom] = useState<number | null>(null);
  const handleLayout = useCallback(({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    setFieldBottom(layout.y + layout.height);
  }, []);
  const maxHeight =
    suggestionsBottom !== undefined && fieldBottom !== null
      ? suggestionsMaxHeight(suggestionsBottom, fieldBottom)
      : undefined;
  useEffect(() => {
    if (inline) {
      onSuggestionsChange?.(inlineSuggestions);
    }
  }, [inline, inlineSuggestions, onSuggestionsChange]);

  const handleFocus = useCallback(() => {
    setFocused(true);
    setClosed(false);
    onFocusChange?.(true);
  }, [onFocusChange]);
  const handleBlur = useCallback(() => {
    setFocused(false);
    onFocusChange?.(false);
  }, [onFocusChange]);
  const handleChangeText = useCallback(
    (next: string) => {
      setClosed(false);
      onChangeText(next);
    },
    [onChangeText],
  );
  // The Enter rule (gym map only): the first row shown, gym before town.
  const handleSubmit = useCallback(() => {
    setClosed(true);
    const [firstGym] = shownGyms;
    const [firstPlace] = shownPlaces;
    if (onSelectGym && firstGym) {
      onSelectGym(firstGym.gym);
    } else if (onSelectGym && firstPlace) {
      onSelectPlace(firstPlace);
    } else {
      onSubmit();
    }
  }, [onSubmit, onSelectGym, onSelectPlace, shownGyms, shownPlaces]);
  const handleSelectGym = useCallback(
    (gym: GymFinderGym) => {
      setClosed(true);
      onSelectGym?.(gym);
    },
    [onSelectGym],
  );
  const handleSelectPlace = useCallback(
    (place: PlaceSuggestion) => {
      setClosed(true);
      onSelectPlace(place);
    },
    [onSelectPlace],
  );

  return (
    <View style={styles.column} onLayout={handleLayout}>
      <GymSearchInput
        text={text}
        label={fieldLabel}
        selectTextOnFocus={hasSelectedPlace}
        busy={isGeocoding}
        showClear={text.length > 0 || hasSelectedPlace}
        clearLabel={t('mobile.gyms.clearSearch')}
        onChangeText={handleChangeText}
        onSubmit={handleSubmit}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onClear={onClear}
      />
      {shownGyms.length > 0 || shownPlaces.length > 0 ? (
        <View
          style={[
            searchSuggestionStyles.panel,
            { backgroundColor: systemColors.background, borderColor: systemColors.separator },
          ]}
          accessibilityLabel={t('mobile.gyms.placesLabel')}
          testID="gym-search-places"
        >
          {/* A tap on a row lands while the keyboard is up. */}
          <ScrollView style={{ maxHeight }} keyboardShouldPersistTaps="handled" testID="gym-search-places-scroll">
            {shownGyms.map((suggestion) => (
              <GymSuggestionRow key={suggestion.gym.uuid} suggestion={suggestion} onSelectGym={handleSelectGym} />
            ))}
            {shownPlaces.map((place) => (
              <PlaceRow key={place.id} place={place} onSelectPlace={handleSelectPlace} />
            ))}
            {shownPlaces.length > 0 ? (
              <Text variant="caption2" tone="secondary" style={searchSuggestionStyles.attribution}>
                {t('mobile.gyms.placesAttribution')}
              </Text>
            ) : null}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

/** One gym under the field, above the towns: its name, then where it is and how far. */
const GymSuggestionRow = memo(function GymSuggestionRow({
  suggestion,
  onSelectGym,
}: {
  suggestion: GymSuggestion;
  onSelectGym: (gym: GymFinderGym) => void;
}) {
  const { gym, detail } = suggestion;
  const handlePress = useCallback(() => onSelectGym(gym), [onSelectGym, gym]);
  return (
    <SearchSuggestionRow
      icon="gym"
      title={gym.name}
      detail={detail}
      onPress={handlePress}
      testID={`gym-search-gym-${gym.uuid}`}
    />
  );
});

/** One town under the field. At most three, so a plain map, not a list. */
const PlaceRow = memo(function PlaceRow({
  place,
  onSelectPlace,
}: {
  place: PlaceSuggestion;
  onSelectPlace: (place: PlaceSuggestion) => void;
}) {
  const handlePress = useCallback(() => onSelectPlace(place), [onSelectPlace, place]);
  return (
    <SearchSuggestionRow
      icon="location"
      title={placeSuggestionLabel(place)}
      onPress={handlePress}
      testID={`gym-search-place-${place.id}`}
    />
  );
});

const styles = StyleSheet.create({
  // Above its later siblings, so the floating suggestions draw over them.
  column: { zIndex: 1 },
});
