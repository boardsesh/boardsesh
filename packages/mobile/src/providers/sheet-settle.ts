import { Platform } from 'react-native';

/** How long after JS asks a native sheet to dismiss we treat it as still
 * animating (the ceiling before we let the next transition run). iOS modal sheet
 * present/dismiss is ~0.4-0.5s; Android material is quicker. This is the primary
 * settle signal on Android and the fallback ceiling on iOS (where the accurate
 * native `onDismiss` normally resolves the settle first, unless a Host was torn
 * down mid-animation and the event never arrives). */
const IOS_SHEET_SETTLE_MS = 550;
const ANDROID_SHEET_SETTLE_MS = 350;

/**
 * Ceiling for "a dismissed sheet is fully gone". Exported so a caller that has to
 * act AFTER a native sheet has left the screen — raising a toast, which is a
 * root-level JS view and would otherwise render behind it — waits the same amount
 * of time the sheet coordinator does, instead of guessing its own number.
 */
export const SHEET_SETTLE_MS = Platform.OS === 'ios' ? IOS_SHEET_SETTLE_MS : ANDROID_SHEET_SETTLE_MS;

/**
 * After an iOS dismiss settled on the ceiling, how much longer the next present
 * waits for the native `onDismiss`. UIKit drops a present that starts during a
 * dismiss. SwiftUI then counts the sheet as up, so asking again does nothing and
 * the sheet never shows. Waiters and `onFullyDismissed` still run at the ceiling; `whenGone` waits too.
 */
export const LATE_DISMISS_HOLD_MS = 450;
