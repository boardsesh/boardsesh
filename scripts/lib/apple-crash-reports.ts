import { AppleAnalyticsError } from './apple-analytics-client.ts';

const requiredHeaders = [
  'Date',
  'App Name',
  'App Apple Identifier',
  'App Version',
  'Device',
  'Platform Version',
  'Crashes',
  'Unique Devices',
];

export interface CrashRow {
  date: string;
  appVersion: string;
  device: string;
  platformVersion: string;
  crashes: number;
  uniqueDevices: number;
}

export interface CrashBatch {
  instanceId: string;
  processingDate: string;
  rows: CrashRow[];
}

export interface CrashPartition {
  date: string;
  processingDate: string;
  rows: CrashRow[];
}

export function reportDate(input: string): string {
  const parsed = new Date(`${input}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(input) ||
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== input
  ) {
    throw new AppleAnalyticsError('schema-error', 'Apple report contains an invalid date.');
  }
  return input;
}

/** Apple report files are tab-separated, including quoted cells and CRLF. */
function tabularRows(source: string): string[][] {
  const rows: string[][] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let closedQuote = false;
  const finishCell = () => {
    cells.push(cell);
    cell = '';
    closedQuote = false;
  };
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
        closedQuote = true;
      } else {
        cell += character;
      }
    } else if (character === '"' && cell === '' && !closedQuote) {
      quoted = true;
    } else if (character === '\t') {
      finishCell();
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && source[index + 1] === '\n') {
        index += 1;
      }
      finishCell();
      if (cells.some((entry) => entry !== '')) {
        rows.push(cells);
      }
      cells = [];
    } else if (closedQuote || character === '"') {
      throw new AppleAnalyticsError('schema-error', 'Apple report contains malformed quoted cells.');
    } else {
      cell += character;
    }
    if (cell.length > 2048 || cells.length > 40 || rows.length > 100_000) {
      throw new AppleAnalyticsError('schema-error', 'Apple report exceeds the tabular parsing limits.');
    }
  }
  if (quoted) {
    throw new AppleAnalyticsError('schema-error', 'Apple report contains an unterminated quoted cell.');
  }
  if (cell !== '' || cells.length > 0 || closedQuote) {
    finishCell();
    if (cells.some((entry) => entry !== '')) {
      rows.push(cells);
    }
  }
  return rows;
}

function count(input: string): number {
  if (!/^\d+$/.test(input) || !Number.isSafeInteger(Number(input))) {
    throw new AppleAnalyticsError('schema-error', 'Apple crash counts must be nonnegative safe integers.');
  }
  return Number(input);
}

export function parseCrashReport(source: string, appId: string): CrashRow[] {
  const rows = tabularRows(source.replace(/^\uFEFF/, ''));
  if (rows.length === 0) {
    throw new AppleAnalyticsError('schema-error', 'Apple report has no header.');
  }
  const headers = rows[0].map((header) => header.replaceAll('\u00a0', ' ').trim());
  if (new Set(headers).size !== headers.length || requiredHeaders.some((header) => !headers.includes(header))) {
    throw new AppleAnalyticsError('schema-error', 'Apple App Crashes report has an unsupported header schema.');
  }
  return rows.slice(1).map((cells) => {
    if (cells.length !== headers.length) {
      throw new AppleAnalyticsError('schema-error', 'Apple crash report row does not match its headers.');
    }
    const column = (name: string) => cells[headers.indexOf(name)];
    if (column('App Apple Identifier') !== appId) {
      throw new AppleAnalyticsError('schema-error', 'Apple crash report contains a different app identifier.');
    }
    if (['App Version', 'Device', 'Platform Version'].some((name) => column(name).trim() === '')) {
      throw new AppleAnalyticsError('schema-error', 'Apple crash report is missing a cohort dimension.');
    }
    return {
      date: reportDate(column('Date')),
      appVersion: column('App Version'),
      device: column('Device'),
      platformVersion: column('Platform Version'),
      crashes: count(column('Crashes')),
      uniqueDevices: count(column('Unique Devices')),
    };
  });
}

/** A later processing date replaces the full set for each represented event date. */
export function latestCrashPartitions(batches: CrashBatch[]): CrashPartition[] {
  const byDate = new Map<string, { processingDate: string; rows: CrashRow[] }>();
  for (const batch of batches) {
    reportDate(batch.processingDate);
    const partitions = new Map<string, CrashRow[]>();
    for (const row of batch.rows) {
      const partition = partitions.get(row.date) ?? [];
      partition.push(row);
      partitions.set(row.date, partition);
    }
    for (const [date, rows] of partitions) {
      const previous = byDate.get(date);
      if (previous?.processingDate === batch.processingDate) {
        throw new AppleAnalyticsError('schema-error', 'Apple supplied ambiguous revisions for one event date.');
      }
      if (!previous || previous.processingDate < batch.processingDate) {
        byDate.set(date, { processingDate: batch.processingDate, rows });
      }
    }
  }
  return [...byDate]
    .sort(([first], [second]) => first.localeCompare(second))
    .map(([date, partition]) => ({ date, ...partition }));
}

export function latestCrashRows(batches: CrashBatch[]): CrashRow[] {
  return latestCrashPartitions(batches).flatMap((partition) => partition.rows);
}

export interface CrashCohort {
  appVersion: string;
  platformVersion: string;
  crashes: number;
}

export function crashCohorts(rows: CrashRow[]): CrashCohort[] {
  const cohorts = new Map<string, CrashCohort>();
  for (const row of rows) {
    const key = JSON.stringify([row.appVersion, row.platformVersion]);
    const cohort = cohorts.get(key) ?? { appVersion: row.appVersion, platformVersion: row.platformVersion, crashes: 0 };
    cohort.crashes += row.crashes;
    if (!Number.isSafeInteger(cohort.crashes)) {
      throw new AppleAnalyticsError('schema-error', 'Apple aggregate crash count exceeds the safe integer range.');
    }
    cohorts.set(key, cohort);
  }
  // Unique-device counts overlap across dates and device types. Never sum them.
  return [...cohorts.values()].sort((first, second) => second.crashes - first.crashes);
}
