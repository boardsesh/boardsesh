import { useMemo } from 'react';
import { repeatsOf } from '../attempts/log-project';
import type { LogbookGroupUnit } from '../you/logbook-list-rows';

/** The logs behind one row: all of them for "Combine repeats". */
export const logsOf = (ascent: LogbookGroupUnit): readonly string[] =>
  repeatsOf(ascent)?.map(({ uuid }) => uuid) ?? [ascent.uuid];

const NO_LOGS: readonly string[] = [];

/** The same, as one list for as long as they are the same logs. None while the row reads nothing about them. */
export function useRowLogs(ascent: LogbookGroupUnit, isRead: boolean): readonly string[] {
  // By value: the list builds its groups anew for every page, and an unchanged row must not blink.
  const key = isRead ? logsOf(ascent).join(' ') : '';
  return useMemo(() => (key === '' ? NO_LOGS : key.split(' ')), [key]);
}
