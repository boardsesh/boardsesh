import { describe, expect, it } from 'vitest';
import {
  crashCohorts,
  latestCrashRows,
  parseCrashReport,
  reportDate,
  type CrashRow,
} from '../lib/apple-crash-reports.ts';

const appId = '6761350784';
const headers = 'Date\tApp Name\tApp Apple Identifier\tApp Version\tDevice\tPlatform Version\tCrashes\tUnique Devices';
const row: CrashRow = {
  date: '2026-12-14',
  appVersion: '2.8.3',
  device: 'iPhone',
  platformVersion: 'iOS 17.6.1',
  crashes: 8,
  uniqueDevices: 5,
};

describe('Apple App Crashes reports', () => {
  it('parses the documented tab-delimited schema, BOM, CRLF and quoted app names', () => {
    const report = `\uFEFF${headers}\r\n2026-12-14\t"Boardsesh\tClimbing"\t${appId}\t2.8.3\tiPhone\tiOS 17.6.1\t8\t5\r\n`;
    expect(parseCrashReport(report, appId)).toEqual([row]);
  });

  it('accepts a valid header-only report without inventing zero events', () => {
    expect(parseCrashReport(`${headers}\n`, appId)).toEqual([]);
  });

  it.each([
    ['wrong app', `2026-12-14\tBoardsesh\t123\t2.8.3\tiPhone\tiOS 17.6.1\t8\t5`, 'different app'],
    ['negative count', `2026-12-14\tBoardsesh\t${appId}\t2.8.3\tiPhone\tiOS 17.6.1\t-1\t5`, 'nonnegative'],
    [
      'unsafe count',
      `2026-12-14\tBoardsesh\t${appId}\t2.8.3\tiPhone\tiOS 17.6.1\t9007199254740992\t5`,
      'safe integers',
    ],
    ['invalid date', `2026-02-30\tBoardsesh\t${appId}\t2.8.3\tiPhone\tiOS 17.6.1\t8\t5`, 'invalid date'],
    ['missing OS', `2026-12-14\tBoardsesh\t${appId}\t2.8.3\tiPhone\t\t8\t5`, 'cohort dimension'],
    ['short row', '2026-12-14\tBoardsesh', 'headers'],
    ['bad quoting', '2026-12-14\t"Boardsesh', 'unterminated'],
  ])('fails closed on %s', (_scenario, cells, message) => {
    expect(() => parseCrashReport(`${headers}\n${cells}\n`, appId)).toThrow(message);
  });

  it('rejects unsupported or duplicate header schemas', () => {
    expect(() => parseCrashReport(headers.replace('Crashes', 'Count'), appId)).toThrow('header schema');
    expect(() => parseCrashReport(`${headers}\tDate`, appId)).toThrow('header schema');
    expect(() => parseCrashReport('', appId)).toThrow('no header');
  });

  it.each(['2026-13-01', '2026-12-32', 'not-a-date'])(
    'rejects invalid date %s without a native Date exception',
    (date) => {
      expect(() => reportDate(date)).toThrow('Apple report contains an invalid date');
    },
  );

  it('replaces the whole represented date, including a cohort removed by correction', () => {
    const oldSecondCohort = { ...row, appVersion: '2.8.2', crashes: 10 };
    const olderDay = { ...row, date: '2026-12-13', crashes: 3 };
    const corrected = { ...row, crashes: 2, uniqueDevices: 2 };
    const rows = latestCrashRows([
      { instanceId: 'new', processingDate: '2026-12-15', rows: [corrected] },
      { instanceId: 'old', processingDate: '2026-12-14', rows: [row, oldSecondCohort, olderDay] },
    ]);
    expect(rows).toEqual([olderDay, corrected]);
    expect(crashCohorts(rows)).toEqual([{ appVersion: '2.8.3', platformVersion: 'iOS 17.6.1', crashes: 5 }]);
  });

  it('does not treat overlapping unique-device counts as distinct lost users', () => {
    const cohorts = crashCohorts([row, { ...row, device: 'iPad', crashes: 9, uniqueDevices: 5 }]);
    expect(cohorts).toEqual([{ appVersion: '2.8.3', platformVersion: 'iOS 17.6.1', crashes: 17 }]);
    expect(cohorts[0]).not.toHaveProperty('uniqueDevices');
  });

  it('rejects ambiguous same-processing-date revisions', () => {
    expect(() =>
      latestCrashRows([
        { instanceId: 'first', processingDate: '2026-12-15', rows: [row] },
        { instanceId: 'second', processingDate: '2026-12-15', rows: [row] },
      ]),
    ).toThrow('ambiguous revisions');
  });
});
