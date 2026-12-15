# Apple App Store crash monitoring

`mobile-store-crash-monitor.yml` reads Apple's **App Crashes** analytics independently
of Boardsesh startup. This covers an evidence source Sentry and Observe cannot
create when the loader terminates the process before `main`, such as the
iOS 17 libc++ launch failure in App Store 2.8.3 (5).

The compiled native-symbol gate remains the immediate prevention layer. Apple's
reports provide delayed population evidence, including reported crashes that
occur before our reporters initialize. They do not identify a crash as a loader
failure, deliver individual stack traces, or measure every unsuccessful install.

## Run and initialize

The workflow runs daily at 21:31 UTC. A manual dispatch must target `main`.
Pull requests run fixture tests without store credentials. The production job
uses the existing `Production` secrets:

- `APP_STORE_CONNECT_API_KEY_ID`
- `APP_STORE_CONNECT_ISSUER_ID`
- `APP_STORE_CONNECT_API_KEY_BASE64`

It checks Apple's app identifier `6761350784` and bundle identifier
`com.boardsesh.app` before reading reports. Normal runs only read existing reports.
If no active `ONGOING` request exists, the run fails as `not-requested` or
`request-inactive`. A trusted manual dispatch with `initialize_reports: true`
creates the missing ongoing request. It never deletes requests or submits a store
version. Creation requires an Apple Admin role; reading permits Admin, Sales and
Reports, or Finance. The existing key's reporting role must be checked by the
first production run; a `403` fails visibly and does not change any permissions.

Apple normally takes **1–2 days** to generate the first reports. Initialization
therefore ends as `awaiting-report`, with a failing status until data is actually
available. Do not disable that failure to get a green run.

## Alert policy and coverage

The monitor groups returned crash counts by reported **app version and OS
version** over 14 event dates. Every platform in the report is covered. The
default threshold is provisionally **one reported crash per cohort**, so the
initial deployment favors visibility. This is a count threshold, not a crash
rate or a statistically established fleet baseline. Set repository variable
`APP_STORE_CRASH_COUNT_THRESHOLD` to change the scheduled-run threshold; a manual
dispatch can supply `crash_count_threshold`.

The monitor fails the Actions run when a cohort crosses the threshold. The step
summary and `apple-crash-monitor-summary` artifact show the aggregates and the
coverage state. No issues, emails, chat posts or other outbound messages are
created by the monitor. Maintainers should enable their normal Actions failure
notifications for this workflow.

The result distinguishes:

| State | Meaning |
| --- | --- |
| `crashes-observed` | A returned cohort crossed the configured count threshold. |
| `below-alert-threshold` | Reported crashes exist, below the configured threshold. |
| `no-crashes-in-returned-data` | Valid fresh rows contained zero crash counts; this is not a fleet-health claim. |
| `not-requested`, `request-inactive`, `awaiting-report` | Collection has not established current coverage. |
| `insufficient-or-suppressed-data` | Returned instances or rows do not establish coverage. |
| `stale` | Processing is over three days old, or the newest returned event is over five days old. |
| `forbidden`, `authentication-failed`, `transport-error`, `schema-error`, `configuration-error` | Access, transport or validation failed. |

Every unavailable or stale state fails. Missing or suppressed data is never
converted to a healthy zero. Only the two explicit, fresh below-threshold states
can pass, and their summaries retain the limitations.

Freshness comes from selected report partitions inside the monitoring window,
after every segment and correction is assembled. A newer header-only instance,
or one that only corrects dates outside the window, cannot make older rows appear
fresh. If it contributes no in-window rows, current coverage remains unknown.

## Apple's reporting limits

Apple includes opted-in users and only generates the standard App Crashes report
when events exist from at least five users. Daily data can arrive or change for
**five days**. Sparse cohorts may be invisible. These reports cannot guarantee a
real-time alert for a single new climber, or tell us the exact number of potential
users lost. We do not divide crash counts by independently sampled installs or
sessions, and do not sum overlapping unique-device counts across dates or device
types.

The expanded crash report is a possible later source: it includes crashes without
logs on iOS/iPadOS 17.4+, but suppresses rows below five and can arrive eight days
late. It is deliberately not mixed with standard reports here; mixing their
counts would double-count crashes. Its `Build` field refers to the device build,
not the App Store app build.

## Download and correction rules

The client follows Apple's request → report → daily instance → segment API chain,
with a 20-page limit and bounded request retries. It assembles every segment of an
instance before applying corrections. For each represented event date, a newer
`processingDate` replaces the entire older set of rows. It never adds overlapping
instances together. Ambiguous same-processing-date revisions fail for inspection.

Segment URLs are short-lived credentials. They are never logged. Downloads use
HTTPS on approved Apple or S3 hosts, receive no App Store bearer token, reject
redirects, and validate compressed size and MD5 against Apple's segment metadata.
An unsupported checksum format fails closed. A segment is limited to 20 MiB
compressed and 64 MiB decompressed. The parser checks the documented tab-delimited
headers and app identifier. Raw reports remain in memory and are not uploaded or
committed; only aggregate coverage evidence is retained for 14 days.

## Production verification

Fixture tests verify pagination, corrections, failure states, cohort thresholds
and credential boundaries. They do not prove Apple reporting access or the live
payload schema. After merge, dispatch the monitor from `main` without initialization
first, inspect its state, then initialize only if needed. Confirm the actual report
name, fields, compressed size/checksum and fresh processing dates in that trusted
run. If Apple returns a new schema or download host, inspect it before updating
the strict reader. A fixture-green PR does not establish production coverage.

Apple's documentation: [report downloads](https://developer.apple.com/documentation/appstoreconnectapi/downloading-analytics-reports),
[App Crashes](https://developer.apple.com/documentation/analytics-reports/app-crashes),
[data corrections](https://developer.apple.com/documentation/analytics-reports/data-completeness-corrections),
[segments](https://developer.apple.com/documentation/appstoreconnectapi/get-v1-analyticsreportinstances-_id_-segments).
