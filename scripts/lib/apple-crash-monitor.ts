import {
  AppleAnalyticsClient,
  AppleAnalyticsError,
  textAttribute,
  type AnalyticsFailure,
  type AnalyticsResource,
} from './apple-analytics-client.ts';
import {
  crashCohorts,
  latestCrashPartitions,
  parseCrashReport,
  reportDate,
  type CrashBatch,
  type CrashCohort,
} from './apple-crash-reports.ts';

export type CrashMonitorState =
  | AnalyticsFailure
  | 'not-requested'
  | 'request-inactive'
  | 'awaiting-report'
  | 'stale'
  | 'insufficient-or-suppressed-data'
  | 'crashes-observed'
  | 'below-alert-threshold'
  | 'no-crashes-in-returned-data';

export interface CrashMonitorOptions {
  appId: string;
  initializeReports?: boolean;
  now?: Date;
  lookbackDays?: number;
  crashCountThreshold?: number;
}

export interface CrashMonitorResult {
  state: CrashMonitorState;
  failed: boolean;
  message: string;
  checkedAt: string;
  appId: string;
  windowStart: string;
  windowEnd: string;
  crashCountThreshold: number;
  latestProcessingDate: string | null;
  latestEventDate: string | null;
  reportedCrashes: number | null;
  cohorts: CrashCohort[];
  alertCohorts: CrashCohort[];
  limitations: string[];
}

export type AnalyticsReader = Pick<AppleAnalyticsClient, 'single' | 'collection' | 'initialize' | 'download'>;
const dayMilliseconds = 24 * 60 * 60 * 1000;

function daysBefore(now: Date, days: number): string {
  return new Date(now.getTime() - days * dayMilliseconds).toISOString().slice(0, 10);
}

function route(resourceType: string, id: string, relationship: string): string {
  return `/v1/${resourceType}/${encodeURIComponent(id)}/${relationship}`;
}

function activeRequests(requests: AnalyticsResource[]): AnalyticsResource[] {
  return requests.filter((request) => {
    if (textAttribute(request, 'accessType') !== 'ONGOING') {
      return false;
    }
    if (typeof request.attributes.stoppedDueToInactivity !== 'boolean') {
      throw new AppleAnalyticsError('schema-error', 'Apple report request is missing its activity state.');
    }
    return request.attributes.stoppedDueToInactivity === false;
  });
}

export async function monitorAppleCrashes(
  client: AnalyticsReader,
  options: CrashMonitorOptions,
): Promise<CrashMonitorResult> {
  const now = options.now ?? new Date();
  const lookbackDays = options.lookbackDays ?? 14;
  const crashCountThreshold = options.crashCountThreshold ?? 1;
  if (
    !/^\d+$/.test(options.appId) ||
    !Number.isInteger(lookbackDays) ||
    lookbackDays < 5 ||
    lookbackDays > 31 ||
    !Number.isSafeInteger(crashCountThreshold) ||
    crashCountThreshold < 1
  ) {
    throw new Error('Invalid app identifier, lookback (5–31 days), or crash threshold (positive integer).');
  }
  const result: CrashMonitorResult = {
    state: 'awaiting-report',
    failed: true,
    message: 'Apple has not returned crash data yet.',
    checkedAt: now.toISOString(),
    appId: options.appId,
    windowStart: daysBefore(now, lookbackDays - 1),
    windowEnd: daysBefore(now, 0),
    crashCountThreshold,
    latestProcessingDate: null,
    latestEventDate: null,
    reportedCrashes: null,
    cohorts: [],
    alertCohorts: [],
    limitations: [
      'Apple includes only opted-in diagnostics and suppresses reports below its five-user privacy threshold.',
      'Daily App Crashes data can change for five days; this monitor does not detect one failed install in real time.',
      'Reported crashes are counts, not crash rates or a count of all lost users. Unique devices are not summed.',
    ],
  };
  const unavailable = (state: CrashMonitorState, message: string) => ({ ...result, state, message });
  try {
    const app = await client.single(`/v1/apps/${options.appId}`, 'apps');
    if (app.id !== options.appId || textAttribute(app, 'bundleId') !== 'com.boardsesh.app') {
      throw new AppleAnalyticsError('schema-error', 'Apple app identity does not match Boardsesh.');
    }
    const requests = await client.collection(
      route('apps', options.appId, 'analyticsReportRequests'),
      'analyticsReportRequests',
    );
    const active = activeRequests(requests);
    if (active.length > 1) {
      throw new AppleAnalyticsError('schema-error', 'Apple returned multiple active ongoing report requests.');
    }
    if (active.length === 0) {
      if (options.initializeReports) {
        await client.initialize(options.appId);
        return unavailable(
          'awaiting-report',
          'Ongoing reports requested. Apple normally needs 1–2 days to generate the first reports.',
        );
      }
      const inactive = requests.some((request) => request.attributes.accessType === 'ONGOING');
      return unavailable(
        inactive ? 'request-inactive' : 'not-requested',
        'No active ongoing Apple analytics request. Run the trusted manual workflow with initialize_reports enabled.',
      );
    }
    const reports = await client.collection(
      route('analyticsReportRequests', active[0].id, 'reports'),
      'analyticsReports',
    );
    const crashReports = reports.filter((report) => textAttribute(report, 'name') === 'App Crashes');
    if (crashReports.length > 1) {
      throw new AppleAnalyticsError('schema-error', 'Apple returned ambiguous App Crashes reports.');
    }
    if (crashReports.length === 0) {
      return unavailable(
        'awaiting-report',
        'Apple has not generated the App Crashes report; low-volume data may be suppressed.',
      );
    }
    const instances = await client.collection(
      `${route('analyticsReports', crashReports[0].id, 'instances')}?filter[granularity]=DAILY`,
      'analyticsReportInstances',
    );
    const dated = instances
      .map((instance) => {
        if (textAttribute(instance, 'granularity') !== 'DAILY') {
          throw new AppleAnalyticsError('schema-error', 'Apple returned a non-daily crash report instance.');
        }
        const processingDate = reportDate(textAttribute(instance, 'processingDate'));
        if (processingDate > result.windowEnd) {
          throw new AppleAnalyticsError('schema-error', 'Apple report processing date is in the future.');
        }
        return { instance, processingDate };
      })
      .sort((first, second) => second.processingDate.localeCompare(first.processingDate));
    if (dated.length === 0) {
      return unavailable('awaiting-report', 'Apple has not returned a daily crash report instance.');
    }
    const newestInstanceDate = dated[0].processingDate;
    if (newestInstanceDate < daysBefore(now, 3)) {
      return unavailable(
        'stale',
        'The latest Apple processing date is more than three days old. Current crash coverage is unknown.',
      );
    }
    const batches: CrashBatch[] = [];
    for (const { instance, processingDate } of dated.filter((entry) => entry.processingDate >= result.windowStart)) {
      const segments = await client.collection(
        route('analyticsReportInstances', instance.id, 'segments'),
        'analyticsReportSegments',
      );
      if (segments.length === 0) {
        return unavailable(
          'insufficient-or-suppressed-data',
          'An Apple report instance contains no downloadable segments.',
        );
      }
      const rows = [];
      // Assemble every segment before applying Apple's replacement-by-event-date rule.
      for (const segment of segments) {
        rows.push(...parseCrashReport(await client.download(segment), options.appId));
      }
      if (rows.some((row) => row.date > processingDate)) {
        throw new AppleAnalyticsError('schema-error', 'Apple reported an event after its processing date.');
      }
      batches.push({ instanceId: instance.id, processingDate, rows });
    }
    const partitions = latestCrashPartitions(batches).filter(
      (partition) => partition.date >= result.windowStart && partition.date <= result.windowEnd,
    );
    const rows = partitions.flatMap((partition) => partition.rows);
    if (rows.length === 0) {
      return unavailable(
        'insufficient-or-suppressed-data',
        'Returned reports contain no rows in the monitoring window. This does not mean zero crashes.',
      );
    }
    result.latestEventDate = rows
      .map((row) => row.date)
      .sort()
      .at(-1)!;
    // Processing metadata alone is not coverage. Only selected, in-window
    // partitions contribute freshness after all segments and revisions merge.
    result.latestProcessingDate = partitions
      .map((partition) => partition.processingDate)
      .sort()
      .at(-1)!;
    result.cohorts = crashCohorts(rows);
    result.reportedCrashes = result.cohorts.reduce((total, cohort) => total + cohort.crashes, 0);
    if (!Number.isSafeInteger(result.reportedCrashes)) {
      throw new AppleAnalyticsError('schema-error', 'Apple total crash count exceeds the safe integer range.');
    }
    if (result.latestProcessingDate < daysBefore(now, 3)) {
      return unavailable(
        'stale',
        'The newest processing date contributing in-window rows is more than three days old. Current crash coverage is unknown.',
      );
    }
    if (result.latestProcessingDate !== newestInstanceDate) {
      return unavailable(
        'insufficient-or-suppressed-data',
        'The newest daily instance contains no in-window rows. Older returned rows cannot establish current crash coverage.',
      );
    }
    if (result.latestEventDate < daysBefore(now, 5)) {
      return unavailable(
        'stale',
        'The newest reported event is more than five days old. Current crash coverage is unknown.',
      );
    }
    result.alertCohorts = result.cohorts.filter((cohort) => cohort.crashes >= crashCountThreshold);
    result.failed = result.alertCohorts.length > 0;
    if (result.failed) {
      result.state = 'crashes-observed';
    } else if (result.reportedCrashes > 0) {
      result.state = 'below-alert-threshold';
    } else {
      result.state = 'no-crashes-in-returned-data';
    }
    result.message = result.failed
      ? 'Observed Apple crash counts crossed the configured threshold. Inspect the app-version and OS cohorts.'
      : 'No returned cohort crossed the configured count threshold. This is not proof that every installation launched.';
    return result;
  } catch (error) {
    if (error instanceof AppleAnalyticsError) {
      return unavailable(error.state, error.message);
    }
    return unavailable('transport-error', 'Apple crash monitoring failed before coverage could be established.');
  }
}

function markdownCell(input: string): string {
  return input
    .replace(/[\r\n]/g, ' ')
    .replaceAll('|', '\\|')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

export function crashMonitorMarkdown(result: CrashMonitorResult): string {
  const rows = result.cohorts
    .slice(0, 30)
    .map(
      (cohort) =>
        `| ${markdownCell(cohort.appVersion)} | ${markdownCell(cohort.platformVersion)} | ${cohort.crashes} |`,
    );
  return [
    '## Apple App Store crash coverage',
    '',
    `State: **${result.state}**. ${result.message}`,
    '',
    `Window: ${result.windowStart} to ${result.windowEnd}. Processing date: ${result.latestProcessingDate ?? 'unavailable'}.`,
    `Reported crashes: ${result.reportedCrashes ?? 'unknown'}. Provisional alert threshold: ${result.crashCountThreshold} per app-version/OS cohort.`,
    '',
    '| App version | Platform version | Reported crashes |',
    '| --- | --- | --- |',
    ...rows,
    '',
    ...result.limitations.map((limitation) => `- ${limitation}`),
    '',
    'Reports are retrieved independently of app initialization. This does not classify crashes as pre-main or provide individual crash logs.',
    '',
  ].join('\n');
}
