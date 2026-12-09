// Which accounts on this install had a MoonBoard import under way when the app
// last saw their status.
//
// The root poller (`MoonBoardImportStatusPoller`) follows only what is in the
// status cache, and the cache starts empty on every launch. Without this record
// a copy still running after a relaunch would never be read again unless the
// climber opened Connected apps. With it, launch or sign-in reads the status
// once for a listed account, which fills the cache and hands over to the poller.
// An account that is not listed sends nothing.
//
// Kept in the synchronous settings store, like `moonboardImportInviteSeenBy`:
// account ids only, newest last, capped, kept through sign-out.

import { getSetting, setSetting } from '../../settings/hooks';

/** How many accounts the record keeps. A shared install rarely has more than two. */
export const MOONBOARD_IMPORT_UNDER_WAY_LIMIT = 5;

/** `accounts` with `userId` listed (last) when `underWay`, or left out when not. */
export function withMoonBoardImportUnderWay(accounts: readonly string[], userId: string, underWay: boolean): string[] {
  const others = accounts.filter((account) => account !== userId);
  return underWay ? [...others, userId].slice(-MOONBOARD_IMPORT_UNDER_WAY_LIMIT) : others;
}

function readAccounts(): string[] {
  const stored = getSetting('moonboardImportUnderWayFor');
  return Array.isArray(stored) ? stored : [];
}

/** Whether this account's import was under way when the app last saw it. */
export function hasMoonBoardImportUnderWay(userId: string): boolean {
  return readAccounts().includes(userId);
}

/**
 * Record what the status says for this account. Writes only when the answer
 * changes, so a poll that finds the copy still running costs no settings write
 * (each write re-reads every subscribed setting).
 */
export function recordMoonBoardImportUnderWay(userId: string, underWay: boolean): void {
  const accounts = readAccounts();
  if (accounts.includes(userId) === underWay) {
    return;
  }
  setSetting('moonboardImportUnderWayFor', withMoonBoardImportUnderWay(accounts, userId, underWay));
}
