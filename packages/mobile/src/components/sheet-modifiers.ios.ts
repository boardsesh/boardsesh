import { ignoreSafeArea, preferredColorScheme } from '@expo/ui/swift-ui/modifiers';

/**
 * SwiftUI keeps a sheet's content above the home indicator, so a list body
 * stopped about 34pt short of the sheet's rounded edge and its rows were cut
 * by a straight line there (#8382). A body that clears the inset inside its own
 * scroll content (`bodyClearsBottomInset`) runs under the edge instead, the way
 * a native sheet's list does.
 */
const LIST_BODY = [ignoreSafeArea({ edges: 'bottom' })];
/**
 * iOS paints a sheet's background to match the phone. Over a screen that is
 * always dark that is light glass under dark-theme text, so the sheet is told.
 */
const DARK = [preferredColorScheme('dark')];
const DARK_LIST_BODY = [...LIST_BODY, ...DARK];

/** What a sheet asks of SwiftUI. Built once: a new array makes `@expo/ui` rebuild its own list on every render. */
export function sheetModifiers(listBody: boolean, alwaysDark: boolean) {
  if (alwaysDark) {
    return listBody ? DARK_LIST_BODY : DARK;
  }
  return listBody ? LIST_BODY : undefined;
}
