# Year recap push

Once a year, a climber with a big logbook year gets one push: "Your 2026 on the wall is ready" / "64 sends over 38 days, month by month." It points the climber at that year's recap story (epic #8682). This page covers who gets it, when, how it stays once a year, the switch, the dry run and what older apps do with it.

Code: `packages/backend/src/services/year-recap-push/` (schedule, reads, push, sweep, flag), `packages/backend/src/scripts/year-recap-push-audience.ts` (dry run).

## When

| Rule | Value | Where |
| --- | --- | --- |
| Window | 1 December to 31 January, read in UTC | `yearRecapPushYear` |
| Year named | December: the year that is ending. January: the year that just ended | `yearRecapPushYear` |
| Send hours | 19:00 to 22:00 UTC | `YEAR_RECAP_PUSH_SEND_HOURS_UTC` |
| Runs | Every 10 minutes inside those hours (`*/10 19-21 * 1,12 *`, pg-boss queue `year-recap-push`) | `YEAR_RECAP_PUSH_CRON` |
| Pace | At most 150 pushes and 150 seconds per run: 900 an hour, 2,700 an evening | `sweep.ts` |

Boardsesh stores no climber's time zone, so there is no local hour to aim at. The fixed window is the evening in the UK and Europe, the afternoon in the Americas, and 06:00 to 09:00 on Australia's east coast. The sweep checks the window and the hours itself, so a run pg-boss fires late does nothing.

A run walks climbers with a live push token by user id and remembers where it stopped, so the next run on that process carries on. Once a walk reaches the end, that process rests until the next UTC day, when a new walk finds climbers who crossed the bar since. A restart or another replica starts a fresh walk; it only rereads climbers not claimed yet.

## Who

A climber gets the push for a year when all of these hold at send time:

1. **Sends.** The year holds at least the bar of sends. The default bar is 50 (`YEAR_RECAP_PUSH_DEFAULT_MIN_SENDS` in `schedule.ts`). `YEAR_RECAP_PUSH_MIN_SENDS` on the backend service overrides it with a whole number; anything else is ignored, and the bar never drops under 10 (`RECAP_MIN_SENDS`), the line below which the app shows no year story.
2. **A phone.** At least one row in `notification_devices` that is active and whose lease has not expired. A climber who turned notifications off for Boardsesh, signed out of the app or never allowed pushes has none.
3. **Not claimed yet** for that year (below).

Sends are counted the way the year recap counts them (`readYearRecapActivity`, the same row filters and joins as `selectProfileTickFacts`): a send is a distinct climb on a board type, flash or send, with merged climbs counted under their canonical uuid. Imported ticks count, Aurora twins count once, and a send only the climber can see counts. A climbing day is a distinct day with any tick, attempts included.

The count reads the instants inside the year in every time zone: 12:00 UTC on 1 January to 10:00 UTC on 31 December. The app counts the year in the phone's zone, so the push never claims more sends than the story shows, and a climber it reaches always has a story to play. The push's numbers can be a few lower than the story's, by sends logged in the first or last hours of the year. Climbing days are read in UTC.

Deleted accounts drop out on their own: deleting `users` cascades to `notification_devices` and the claims. There is no account ban to check (partner developer bans are about the developer program, not climbing), which matches the logbook arrival push.

There is no in-app setting per notification type. Opting out means turning off notifications for Boardsesh, which stops the token. A per-type setting would be a new feature with its own default.

## Once per climber and year

`user_year_recap_pushes` has one row per climber and recap year (primary key `user_id, recap_year`). One transaction inserts that row, the `year_recap_ready` notification, one delivery per live device and their push jobs (`enqueueYearRecapPush`):

- **Already claimed** (another run got there first): the insert does nothing and nothing else is written. Two sweeps at once claim each climber once.
- **No live device:** nothing is claimed, so a phone registered later still gets it on a later walk.
- **Enqueue fails:** the whole transaction rolls back, claim included, and a later walk tries again.
- **Delivery fails after the commit** (Expo rejects it, retries run out, or the recheck below says no): the claim stays and the climber is not pushed again that year. This is the logbook arrival push's rule: a burned claim costs one push, a retried one could send two.

The row keeps only the user, the year and when it was claimed.

## The switch

`year-recap-push` is a server flag for the whole service (`flag.ts`, PostHog id `system:year-recap-push`), off by default, failing closed: no PostHog key, no answer or a flag PostHog does not have all read as off, and only a boolean `true` opens it. Turn it on with a plain 100% release condition. See [feature-flags.md](../operations/feature-flags.md).

While it is off, the sweep reads no climber. The push driver asks again before every delivery attempt, so turning it off also drops pushes already queued.

To turn it off:

1. Set the flag's release condition to 0% in PostHog. Queued pushes stop within the flag cache's lifetime.
2. Or, as a kill switch that does not wait on PostHog, set `FEATURE_FLAG_OVERRIDES=year-recap-push=false` on the backend service.

To narrow it instead, raise `YEAR_RECAP_PUSH_MIN_SENDS`.

## Dry run

The count of climbers the sweep would reach, without sending anything. It reads one `REPEATABLE READ READ ONLY` transaction, refuses a primary unless `--allow-primary` is passed, and prints one number, never an id:

```sh
DATABASE_URL="$BOARDSESH_READONLY_DATABASE_URL" \
  vp exec tsx packages/backend/src/scripts/year-recap-push-audience.ts --year 2026 --min-sends 50
```

Both options are optional. The year defaults to the one a push today would name (last year from February to November); the bar defaults to the sweep's own. Climbers already claimed are left out, so after a send it counts who is still to come.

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

Before every attempt the driver (`spray-detection-notifications.ts`) rechecks the flag, that the notice is still this climber's, and that the year still has 10 sends; the counts are read then.

The data is `{ type: 'follow', userId: '', notificationType: 'year_recap_ready', notificationUuid, recapYear }`. `type: 'follow'` is a carrier for apps that predate this push: every JS bundle opens the Profile tab for `follow`, and the Profile tab has never read `userId`. The app's own route for the push comes in a follow-up change; until then every app opens the Profile tab. The notification row exists only for the deliveries: the feed and the unread count never list it (`NOTIFICATION_TYPES_OUTSIDE_DEFAULT_RULE`).

## Cost

`boardsesh_ticks` is never scanned. Per candidate page and climber:

1. **Candidate page**: `notification_devices_user_idx` from the last user id, active and unexpired rows only, an anti join on the claim's primary key, `LIMIT 50`.
2. **Tick probe**: `LIMIT 1 OFFSET bar-1` over `boardsesh_ticks_user_climbed_at_idx` for the year's range. A climber with fewer ticks than the bar, most of them, stops here after reading at most that many index entries.
3. **Full count**, only past the probe: one range scan of the same index for the year, with a primary-key probe per tick into `board_climb_aliases` and `board_climbs`, and the logbook's own row filters. The same query shape the Profile's year scope runs.

Claimed climbers are left out at step 1, so nothing is counted twice. No new index.

## Storage

Migration `0372_year_recap_push` adds the `year_recap_ready` notification type and `user_year_recap_pushes` (`user_id`, `recap_year`, `claimed_at`; foreign key to `users` with `ON DELETE CASCADE`).
