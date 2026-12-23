import { memo, useCallback, useState } from 'react';
import { Keyboard, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  GYM_FINDER_COPY,
  copy as copyRef,
  type DistanceUnits,
  type FinderGym,
  type SearchSuggestion,
} from '@boardsesh/gym-finder';
import type { GymFinderCopy } from '../../lib/gym-map/use-gym-finder-copy';
import type { GymSearchRecent } from '../../lib/gym-map/gym-search-recents';
import { GymSearchInput } from '../gym-directory/GymSearchInput';
import { suggestionsMaxHeight } from '../gym-directory/SearchSuggestionRow';
import { GymMapSuggestions } from './GymMapSuggestions';
import type { GymMapSearchModel } from './use-gym-map-search';

export type GymMapSearchProps = Pick<
  GymMapSearchModel,
  'text' | 'query' | 'picked' | 'listOpen' | 'isGeocoding' | 'suggestions' | 'onChangeText' | 'onSubmit' | 'clear'
> & {
  recents: readonly GymSearchRecent[];
  yourGyms: readonly FinderGym[];
  units: DistanceUnits;
  copy: GymFinderCopy;
  /**
   * How far below the top of the field's parent the list may reach: the
   * keyboard's top while it is up. The list scrolls within it.
   */
  suggestionsBottom?: number;
  onPick: (suggestion: SearchSuggestion<FinderGym>) => void;
  onPickRecent: (recent: GymSearchRecent) => void;
  onPickGym: (gym: FinderGym) => void;
  onNearMe: () => void;
  onFocusChange: (focused: boolean) => void;
};

/**
 * The gym map's search field and the list under it (verdict §2.3). The list
 * shows while the field has focus and no pick stands in it (`listOpen`). A
 * pick closes the keyboard, so the map and the place card show.
 */
export const GymMapSearch = memo(function GymMapSearch({
  text,
  query,
  picked,
  listOpen,
  isGeocoding,
  suggestions,
  onChangeText,
  onSubmit,
  clear,
  recents,
  yourGyms,
  units,
  copy,
  suggestionsBottom,
  onPick,
  onPickRecent,
  onPickGym,
  onNearMe,
  onFocusChange,
}: GymMapSearchProps) {
  const { t } = useTranslation('boards');
  const [fieldBottom, setFieldBottom] = useState<number | null>(null);
  const onLayout = useCallback(({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    setFieldBottom(layout.y + layout.height);
  }, []);
  const onFocus = useCallback(() => onFocusChange(true), [onFocusChange]);
  const onBlur = useCallback(() => onFocusChange(false), [onFocusChange]);
  const pickAndClose = useCallback(
    (suggestion: SearchSuggestion<FinderGym>) => {
      Keyboard.dismiss();
      onPick(suggestion);
    },
    [onPick],
  );
  const recentAndClose = useCallback(
    (recent: GymSearchRecent) => {
      Keyboard.dismiss();
      onPickRecent(recent);
    },
    [onPickRecent],
  );
  const gymAndClose = useCallback(
    (gym: FinderGym) => {
      Keyboard.dismiss();
      onPickGym(gym);
    },
    [onPickGym],
  );
  const nearMeAndClose = useCallback(() => {
    Keyboard.dismiss();
    onNearMe();
  }, [onNearMe]);
  const maxHeight =
    suggestionsBottom !== undefined && fieldBottom !== null
      ? suggestionsMaxHeight(suggestionsBottom, fieldBottom)
      : undefined;
  const placeholder = copy.render(copyRef(GYM_FINDER_COPY.search.placeholder));

  return (
    <View style={styles.column} onLayout={onLayout}>
      <GymSearchInput
        text={text}
        label={placeholder}
        selectTextOnFocus={picked}
        busy={isGeocoding}
        showClear={text.length > 0}
        clearLabel={t('mobile.gyms.clearSearch')}
        onChangeText={onChangeText}
        onSubmit={onSubmit}
        onFocus={onFocus}
        onBlur={onBlur}
        onClear={clear}
      />
      {listOpen ? (
        <GymMapSuggestions
          query={query}
          suggestions={suggestions}
          recents={recents}
          yourGyms={yourGyms}
          units={units}
          copy={copy}
          maxHeight={maxHeight}
          onPick={pickAndClose}
          onPickRecent={recentAndClose}
          onPickGym={gymAndClose}
          onNearMe={nearMeAndClose}
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  // Above the chips and the list, so the floating rows draw over them.
  column: { zIndex: 1 },
});
