import type { PlaceSuggestion } from '@boardsesh/shared-schema';
import type { GymFinderGym } from '@boardsesh/graphql/operations';
import type { GymSuggestion } from './use-gym-name-suggestions';

export type GymSearchFieldProps = {
  text: string;
  hasSelectedPlace: boolean;
  isGeocoding: boolean;
  /** The field's placeholder and accessibility label. Defaults to the gym finder's. */
  placeholder?: string;
  onChangeText: (text: string) => void;
  onSubmit: () => void;
  /** A town picked from the suggestions under the field. */
  onSelectPlace: (place: PlaceSuggestion) => void;
  /**
   * Gyms whose name matches the text, listed above the towns (the gym map).
   * Passing `onSelectGym` also turns on the Enter rule: Enter takes the first
   * row shown, gym or town, and only falls back to `onSubmit` when none is.
   */
  gymSuggestions?: readonly GymSuggestion[];
  onSelectGym?: (gym: GymFinderGym) => void;
  onClear: () => void;
  /**
   * How far below the top of the field's parent the floating suggestions may
   * reach: the panel's bottom, which ends at the keyboard. The suggestions
   * scroll within it. Unset, they take the height of their rows.
   */
  suggestionsBottom?: number;
  /** The field gained or lost focus (a screen can raise its list while typing). */
  onFocusChange?: (focused: boolean) => void;
  /**
   * Where the town suggestions go. `overlay` (the default, the gym map) floats
   * them under the field. `inline` draws none: the field hands them to
   * `onSuggestionsChange` and the screen lists them in its own rows, so nothing
   * floats over the list (the add-a-board gym step's "Places" section).
   */
  suggestionsPlacement?: 'overlay' | 'inline';
  /**
   * With `inline`: the towns to list, every time they change; empty once a
   * town is picked, the search is submitted or there is nothing to suggest.
   * They stay through a blur, so a tap on one in the list is never lost.
   */
  onSuggestionsChange?: (suggestions: readonly PlaceSuggestion[]) => void;
};
