# Referrals and creator deals

Every signed-in climber can use Referrals to share a link or QR code. The app issues a two-word name with digits on first use. Choosing an optional username makes the link personal. Existing links stay valid and cannot move between accounts. Admins can reserve names shorter than seven characters when they enrol a creator. A username is separate from a display name, sign-in credentials and Instagram verification.

## Attribution

Share `https://www.boardsesh.com/r/<name>` by default. When `short-share-links` is enabled, new invitations use `https://bse.sh/r/<name>`. Missing or blocked flag data keeps the www link. Both URLs use the same referral name and remain valid across a switch or rollback. Only dedicated invitations carry credit. Public [share links](../operations/public-share-links.md) stay anonymous. A preview, tap, download or repeat login earns nothing.

| Entry | Handoff |
| --- | --- |
| Installed app with a verified association | The dedicated link opens the invitation. The latest detected invitation is suggested. Without one, the browser handles the link. |
| Browser on Android | Google Play receives `bse_ref` inside the install referrer. Reading it requires the climber's explicit consent to install attribution. |
| Browser on iOS | The standard store listing has no account handoff. A reviewed custom page can open the creator link when the climber taps Open on that page. |
| Desktop | The browser opens www, which saves the invitation for up to a day and redirects to the clean home page. |

The new climber can confirm, change or clear the proposed referrer. Only approved Instagram creators appear in search. Enter a friend's exact link name or reopen their link to recover a missed referral. Settings lets an unassigned account add a referrer for 24 hours from account creation. The first successful assignment is final. The server stores credit independently of analytics. Analytics opt-out never stops a deliberate claim.

The website defers the referral prompt on sign-in, email verification and
first-password pages, including links under `/api/links/auth/`. The invitation
stays available on the next regular page while the account is eligible.

## Goals and privacy

Signup uses the account creation timestamp. Activation requires a confirmed climb display by the controlling climber or a native attempt, send or flash within seven days. Retention requires another qualifying event at least 24 hours later and within 28 days of signup. The server checks activity time, including late uploads. It flags ambiguous dates for review. Unconfirmed local displays cannot be counted.

The account dashboard shows lifetime signups immediately. Lifetime activation and retention counts unlock at five signups. Partners also see their deal totals immediately. No climber names appear on the dashboard. A single referral can reveal activity through changes in totals. The signup prompt explains that tradeoff.

Invites earn [contributor points](https://github.com/boardsesh/boardsesh/issues/8409) through the contribution ledger, which reads the referred account ID, referrer ID, original creation time and exclusion flag (see `docs/product/contribution-points.md`). The Community builder achievement counts invitees earning the inviter points and shows only while the `contribution-points` flag is on for that climber (`contributorPoints` on the dashboard; testers only during QA). The other achievements and cash rewards work independently: the ledger never reads or writes deal, bonus or review rows.

## Invite points

- **Price.** No monthly cap. In each inviter's UTC signup month, invitees 1 to 3 earn 10 when they start climbing (signup + 7 days) and 20 when they come back (signup + 28 days). Invitees 4 to 10 earn 5 and 10. Every later invitee earns 2 and 5. Only activated, non-excluded invites take a position. A veto, an exclusion or a deleted invitee frees its position, and later invitees move up.
- **Who earns.** Personal and creator-deal invites alike. An invite waiting for review (`needs_review`) earns once `activated_at` is set.
- **Retroactive credit.** Referrals recorded before the ledger are credited once, from the stored referral cutoff that only an operator sets. Before that, review the dry run and veto farmed invites. Follow "First invite credit" in `docs/product/contribution-points.md`. Old invites are credited silently, so no burst of pushes goes out. The unique index on (kind, referred account) and the deterministic rows mean neither route nor a rerun can pay twice.
- **Community builder.** It follows the live count of invitees holding points. Its 100 % alert fires once.
- **Fraud.** The claim refuses a self-referral and a mutual pair: an account cannot credit someone who already credited it. Admins can veto an invite's points, a whole signup month of an inviter, or every invite of an inviter in `/admin/affiliates`. A month or inviter veto also covers invites made later. These vetoes move points only.
- **Cash stays separate.** A points veto never changes `referrals.excluded`, bonuses or reviews. Excluding a deal invite from its deal (`setExclusion`) removes both its cash credit and its points. Paid creator deals keep their own budgets and rules, and no cash rule reads the ledger.

## Run a deal

1. Open `/admin/affiliates` as a global admin. Confirm the account by ID or exact email. Verify the Instagram handle with the creator before enrollment.
2. Choose the UTC start date, currency and budget. A deal lasts one calendar year. A start today takes effect when saved. No account or Instagram handle can have overlapping deals.
3. Add rules only for paid targets. The unit is one hundredth of the currency. Each rule pays once per group up to its finite repeat count. The sum of all maximum payouts must equal the budget. Stacked rules add together.
4. Review pending bonuses. Exclude invalid signups with a reason. If the count drops below a target, the affected pending award waits for the next qualifying referral. Already approved and paid amounts need manual reconciliation.
5. Pay approved bonuses externally. Record the payment date and reference once. Confirm the transfer in your payment records before retrying. Boardsesh never initiates a transfer.

Ending a deal stops new intake. Earlier signups keep their original qualification windows, including the 24-hour claim window. Personal referrals continue after expiry. No automatic renewal occurs.

## Deployment and QA

Apply the generated Drizzle migration and provision the regular backend job queues before enabling the clients. The `referral-progress` sweep checks due accounts every minute in bounded batches. The backend refreshes recent activity more often than old activity. Check for backlog warnings and failed enqueue or qualification logs. The dashboard remains authoritative when a device cannot receive a push.

Keep `short-share-links` off until the [public share rollout](../operations/public-share-links.md) is ready. Check the www route first. It proxies valid invitations to `/share-links/r/<name>` on the backend, which shares its store redirect and alias lookup with bse.sh. Test the original www QR code again after the switch. Referral credit never requires a flag lookup.

[3.0.0 and the later 2.9.2 tester builds register bse.sh](../operations/public-share-links.md) on both platforms, and `/r/` on www for Android. Older Android builds send www invitations through the browser to Play. Someone who has the app already can enter the invitation name manually. Verify HTTPS and both association documents before a release, and test both signed builds. The invitation handler alone cannot register the domain.

Keep `REFERRAL_IOS_UNIVERSAL_LINKS` unset until the compatible app is distributed. Then set it to `true` on the backend and check the Apple association document includes `/r/*`. For an approved Apple custom product page, set its Open link to the creator's invitation and enter the page UUID on that creator's deal. Test on physical devices before promising automatic credit. A campaign report alone cannot assign an account.

- Open invitations in Instagram with the app installed and after a fresh installation. Check desktop lands on `/`. Check recovery with analytics blocked and install attribution declined.
- Open two different links and choose the earlier creator. Verify the later link cannot replace that choice. Try a second account on the same phone.
- Opt in to reminders and completions separately. A goal of ten should alert at five, eight and ten. A jump to ten should yield only completion. Each recurring group resets the reminder thresholds.
- For a 100-unit budget, offer 10 at each of 10, 20 and 30 signups plus 20 at 30. Reserve 20 for activation and 30 for retention. Verify even 500 signups cannot spend more than 50 on signup bonuses.
- Verify a pre-expiry signup can activate after expiry. Replaying a job or confirming a payment twice must leave the same total.
