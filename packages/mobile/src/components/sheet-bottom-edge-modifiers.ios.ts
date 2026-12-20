import { ignoreSafeArea } from '@expo/ui/swift-ui/modifiers';

/**
 * SwiftUI keeps a sheet's content above the home indicator, so a list body
 * stopped about 34pt short of the sheet's rounded edge and its rows were cut
 * by a straight line there (#8382). A body that clears the inset inside its own
 * scroll content (`bodyClearsBottomInset`) runs under the edge instead, the way
 * a native sheet's list does.
 */
export const LIST_BODY_SHEET_MODIFIERS = [ignoreSafeArea({ edges: 'bottom' })];
