# Year recap push

Once a year, a climber with a big logbook year gets one push: "Your 2026 on the wall is ready" / "64 sends over 38 days, month by month." It goes out at the hour of day they usually log ticks, and a tap opens that year's recap story (`/profile-recap?year=2026`, epic #8682). This page covers who gets it, when, how it stays once a year, the switch, the dry run and what older apps do with it.

Code: `packages/backend/src/services/year-recap-push/` (schedule, tick reads in `activity.ts`, the sweep's memory in `standing.ts`, push, sweep, flag), `packages/backend/src/scripts/year-recap-push-audience.ts` (dry run), `packages/mobile/src/notifications/handlers.ts` (the tap).

## When

| Rule | Value | Where |
| --- | --- | --- |
| Window | 1 December to 31 January, read in UTC | `yearRecapPushYear` |
| Year named | December: the year that is ending. January: the year that just ended | `yearRecapPushYear` |
| Send hour | The climber's usual UTC hour and the hour after it; without one, 19:00 to 22:00 UTC | `yearRecapDueHours`, `usualSendHourUtc` |
| Runs | Every 10 minutes, around the clock (`*/10 * * 1,12 *`, pg-boss queue `year-recap-push`) | `YEAR_RECAP_PUSH_CRON` |
| Pace | At most 150 pushes and 150 seconds per run: 900 an hour | `sweep.ts` |

### The climber's hour

Boardsesh stores no climber's time zone, and needs none here: the UTC hour someone logs ticks at is the same moment of their day wherever they are. When the sweep counts a climber's year it also counts, in the same read, how many of the year's ticks fall in each UTC hour, and takes the most common hour (the later one on a tie).

Only ticks with a real time of day count towards the hour: ticks logged in Boardsesh (`origin = 'native'`) that are not day-only (`reporting_time_precision = 'day'` with the time unchanged since). Imports are left out: a MoonBoard row sits at noon UTC, and an Aurora or Kilter time says when it was logged upstream, in a zone nobody recorded. Attempts count; they are time on the board too. Under 10 such ticks in the year, the hour is not trusted and the climber gets the push in the fallback window instead.

The push goes out in the climber's hour or the hour after it, so a run that misses the first hour still lands the same day. A climber whose hours have passed for today (they had no live phone then, or the run's cap was reached) is picked up the next day at the same hour. A climber at 23:00 UTC can also get it at 00:xx, and New Year's Eve into 1 January keeps the same recap year.

There is no quiet-hours guard. Without a time zone none can be worked out, and the chosen hour is, by how it is chosen, an hour this climber is usually awake with their phone in hand. Only the fallback window can land at a bad hour (below).

### The fallback window

19:00 to 22:00 UTC, for climbers without a trusted hour, in local time in December and January:

| Region | Zone | Local time |
| --- | --- | --- |
| US west coast | UTC−8 | 11:00 to 14:00 |
| US east coast | UTC−5 | 14:00 to 17:00 |
| UK | UTC+0 | 19:00 to 22:00 |
| Western and central Europe | UTC+1 | 20:00 to 23:00 |
| Sydney, Melbourne (daylight time) | UTC+11 | 06:00 to 09:00, next day |
| Brisbane | UTC+10 | 05:00 to 08:00, next day |
| Japan, Korea | UTC+9 | 04:00 to 07:00, next day |

Queensland and East Asia get a fallback push before or around waking. The climbers it reaches have under 10 timed Boardsesh ticks in the year, so their sends are mostly imported.

## Who

A climber gets the push for a year when all of these hold at send time:

1. **Sends.** The year holds at least the bar of sends. The default bar is 50 (`YEAR_RECAP_PUSH_DEFAULT_MIN_SENDS` in `schedule.ts`). `YEAR_RECAP_PUSH_MIN_SENDS` on the backend service overrides it with a whole number; anything else is ignored, and the bar never drops under 10 (`RECAP_MIN_SENDS`), the line below which the app shows no year story.
2. **A phone.** At least one row in `notification_devices` that is active and whose lease has not expired. A climber who turned notifications off for Boardsesh, signed out of the app or never allowed pushes has none.
3. **Not claimed yet** for that year (below).

Sends are counted the way the year recap counts them (`readYearRecapActivity`, the same row filters and joins as `selectProfileTickFacts`): a send is a distinct climb on a board type, flash or send, with merged climbs counted under their canonical uuid. Imported ticks count, Aurora twins count once, and a send only the climber can see counts. A climbing day is a distinct day with any tick, attempts included.

The count reads the instants inside the year in every time zone: 12:00 UTC on 1 January to 10:00 UTC on 31 December. The app counts the year in the phone's zone, so the push never claims more sends than the story shows, and a climber it reaches always has a story to play. The push's numbers can be a few lower than the story's, by sends logged in the first or last hours of the year. Climbing days are read in UTC.

Deleted accounts drop out on their own: deleting `users` cascades to `notification_devices` and `user_year_recap_pushes`. There is no account ban to check (partner developer bans are about the developer program, not climbing), which matches the logbook arrival push.

There is no in-app setting per notification type. Opting out means turning off notifications for Boardsesh, which stops the token. A per-type setting would be a new feature with its own default.

## How a run works

`user_year_recap_pushes` holds one row per climber and recap year (primary key `user_id, recap_year`): when the sweep last read the year (`checked_at`), the sends it found (`sends`, null when the year held fewer ticks than the bar so it was not counted), the climber's hour (`send_hour_utc`, null for the fallback) and the claim (`claimed_at`). Each run:

1. **Sends** to climbers due now: read over the bar, not claimed, a live phone, and their hour is this one or the one before (no hour: inside 19:00 to 22:00 UTC). At most 150, in user id order.
2. **Reads** climbers with a live phone whose year has no row yet, or whose row is under the bar, unclaimed and at least a day old. A climber read before is counted again only if one of their ticks was written since that read (`updated_at`, the offline sync cursor, less an hour for writes that were in flight); otherwise only `checked_at` moves. A climber over the bar is not read again; the push recounts at send time.

Nothing lives in the process, so it does not matter which replica runs a job, and a redeploy mid-run loses nothing.

## Once per climber and year

The claim is a conditional update: set `claimed_at` where it is null and `sends` is still over the bar. One transaction makes that update, inserts the `year_recap_ready` notification, one delivery per live device and their push jobs (`enqueueYearRecapPush`):

- **Already claimed** (another run got there first): the update matches nothing and nothing else is written. Two sweeps at once claim each climber once.
- **No live device:** nothing is claimed, so the climber is due again at their next hour.
- **Enqueue fails:** the whole transaction rolls back, claim included, and the next run tries again.
- **Delivery fails after the commit** (Expo rejects it, retries run out, or the recheck below says no): the claim stays and the climber is not pushed again that year. This is the logbook arrival push's rule: a burned claim costs one push, a retried one could send two.

## The switch

`year-recap-push` is a server flag for the whole service (`flag.ts`, PostHog id `system:year-recap-push`), off by default, failing closed: no PostHog key, no answer or a flag PostHog does not have all read as off, and only a boolean `true` opens it. Turn it on with a plain 100% release condition. See [feature-flags.md](../operations/feature-flags.md).

While it is off, the sweep reads no climber. The push driver asks again before every delivery attempt, so turning it off also drops pushes already queued. While PostHog does not answer at all, a queued push is not dropped: the attempt fails and pg-boss tries again (20 retries, at most 5 minutes apart), so a short outage costs nobody their push. One that outlasts the retries, or the 3-hour limit below, does: the claim stays.

To turn it off:

1. Set the flag's release condition to 0% in PostHog. Queued pushes stop within the flag cache's lifetime.
2. Or, as a kill switch that does not wait on PostHog, set `FEATURE_FLAG_OVERRIDES=year-recap-push=false` on the backend service.

To narrow it instead, raise `YEAR_RECAP_PUSH_MIN_SENDS`: it applies at once to climbers already read, and the push driver checks it again before sending. Lowering it reaches climbers already counted under the old bar at once; a climber the tick probe stopped (fewer ticks than the old bar) is counted again only after their logbook changes.

## Dry run

The climbers the sweep would reach, without sending or writing anything. It reads one `REPEATABLE READ READ ONLY` transaction, refuses a primary unless `--allow-primary` is passed, and prints counts, never an id: the total, how many fall back to 19:00 to 22:00 UTC, and how many at each UTC hour, for sizing the per-run cap.

```sh
DATABASE_URL="$BOARDSESH_READONLY_DATABASE_URL" \
  vp exec tsx packages/backend/src/scripts/year-recap-push-audience.ts --year 2026 --min-sends 50
```

Both options are optional. The year defaults to the one a push today would name (last year from February to November); the bar defaults to the sweep's own. It reads every climber fresh rather than the sweep's rows. Climbers already claimed are left out, so after a send it counts who is still to come.

## The push

| Locale | Title | Body |
| --- | --- | --- |
| en-US | Your 2026 on the wall is ready | 64 sends over 38 days, month by month. |
| es | Tu 2026 en el plafón ya está listo | 64 encadenes en 38 días, mes a mes. |
| fr | Ton 2026 sur la board est prêt | 64 croix en 38 jours, mois par mois. |
| de | Dein 2026 am Board ist da | 64 Begehungen und 38 Klettertage, Monat für Monat. |
| it | Il tuo 2026 sul pannello è pronto | 64 ripetizioni in 38 giorni, mese per mese. |
| zh-CN | 你在训练板上的 2026 年回顾出炉了 | 64 次完攀，共 38 天，逐月回顾。 |

Strings live under `push.yearRecap*` in `packages/shared/i18n/locales/<locale>/notifications.json`; a device locale with no catalog reads English. The copy names only the climber's own counts: no grade, no streak, nobody else.

Before every attempt the driver (`spray-detection-notifications.ts`) rechecks the flag, that the notice is still this climber's, that it is still inside the window and was queued less than 3 hours ago (a push held up past the climber's hour is dropped, not sent late), and that the year still clears the bar; the counts are read then.

The data is `{ type: 'follow', userId: '', notificationType: 'year_recap_ready', notificationUuid, recapYear }`. `type: 'follow'` is a carrier for apps that predate this push: every JS bundle opens the Profile tab for `follow`, and the Profile tab has never read `userId`. The notification row exists only for the deliveries: the feed and the unread count never list it (`NOTIFICATION_TYPES_OUTSIDE_DEFAULT_RULE`).

## The tap (app)

| App | What a tap does |
| --- | --- |
| With this route, `profile-summary` on | Opens `/profile-recap?year=2026&source=push`: that year's story on every board, the way the push counted it |
| With this route, `profile-summary` off | Opens the Profile tab |
| With this route, flags not loaded yet | Waits, and handles the tap once the flags resolve |
| An older JS bundle | Reads `type: 'follow'` and opens the Profile tab |

The feed's copy for the type ("Your year on the wall is ready") exists only because the app checks every notification type has words; the feed never shows the row.

`Recap Played` from a story the push opened carries `source: 'push'` (POSTHOG_INVENTORY.md). No new event names; the backend sends no PostHog events for this push.

## Cost

`boardsesh_ticks` is never scanned. Each climber with a live phone is read at most once a day, and counted again only after their logbook changed:

1. **Due climbers**: `user_year_recap_pushes_due_idx` (`recap_year, send_hour_utc` where unclaimed), `LIMIT 150`, with a probe of `notification_devices_user_idx` each.
2. **Climbers to read**: `notification_devices` (live rows) left-joined on the claim table's primary key, `LIMIT 50` a page. Both tables hold one row per phone or per climber.
3. **Changed since the last read**, for a climber read before: one descent of `boardsesh_ticks_sync_cursor_idx` (`user_id, updated_at, id`).
4. **Tick probe**: `LIMIT 1 OFFSET bar-1` over `boardsesh_ticks_user_climbed_at_idx` for the year's range. A climber with fewer ticks than the bar, most of them, stops here after reading at most that many index entries.
5. **Full count**, only past the probe: one range scan of the same index for the year, with a primary-key probe per tick into `board_climb_aliases` and `board_climbs`, and the logbook's own row filters. The hour comes out of the same read. The same query shape the Profile's year scope runs; the push driver runs it once more per delivery attempt.

No new index on `boardsesh_ticks`.

## Storage

Migration `0372_year_recap_push` adds the `year_recap_ready` notification type and `user_year_recap_pushes` (`user_id`, `recap_year`, `checked_at`, `sends`, `send_hour_utc`, `claimed_at`; foreign key to `users` with `ON DELETE CASCADE`; the partial index `user_year_recap_pushes_due_idx`). The row keeps the climber's own year count and usual hour, nothing about anyone else.
