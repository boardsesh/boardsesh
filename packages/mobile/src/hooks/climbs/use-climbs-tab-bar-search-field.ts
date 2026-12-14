import {
  useHeaderSearchField,
  type HeaderSearchBarOptions,
  type HeaderSearchFieldOptions,
} from '../use-header-search-field';

type ClimbsTabBarSearchFieldOptions = Omit<
  HeaderSearchFieldOptions,
  'placement' | 'readPendingName' | 'onSubmit' | 'clearOnClose'
> & {
  /** Climbs is the bar's search tab (`useClimbsTabBarSearch`). Off, no field. */
  enabled: boolean;
  /** The per-board search has been restored, so `name` is this board's. */
  searchReady: boolean;
  /** The name as typed but not yet committed, else the committed one. */
  readPendingName: () => string;
  /** The keyboard's Search key: commit what is typed now. */
  onSubmit: () => void;
};

/**
 * The climb-name search field the bar shows when Climbs is its search tab. iOS
 * takes the Climbs screen's `headerSearchBarOptions` controller into the tab bar,
 * so this returns those options, or `undefined` when the setting is off.
 *
 * The field and Filters' name row edit the same name; `useHeaderSearchField`
 * re-seeds the field when the name changes anywhere else (Filters, a recent
 * filter, a board switch restoring that board's search).
 */
export function useClimbsTabBarSearchField(
  options: ClimbsTabBarSearchFieldOptions,
): HeaderSearchBarOptions | undefined {
  return useHeaderSearchField(options);
}
