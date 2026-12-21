# Email verification and address changes

A password registration or explicit password login needs proof for the exact account
and its current normalized address. Session renewal, offline sync, and linked Apple
or Google subjects keep working. An old `users.emailVerified` date alone is
insufficient. Older signups could set it without the climber opening a message.

## What counts

- A one-hour email link requires a button press on the website. Opening the page
  never consumes a token or creates a session. The browser clears the fragment
  before submission. A resend replaces the previous link for that purpose.
- A completed reset to the current inbox counts. Requesting a reset changes nothing.
- Apple and Google can vouch for the matching address. A new subject can open
  one unambiguous existing account using a verified address. A linked subject
  keeps its account when the provider sends a different address or no address.
  Such a sign-in cannot confirm a different Boardsesh email.
- The proof table records the account ID, normalized address, time and source.
  Existing provider links without matching evidence do not qualify by themselves.

The inbox owner can recover a password account even if someone entered the address
by mistake. A person controlling a matching verified provider address can also
link again after unlinking. Existing passwords remain valid after a provider
match. If someone else set the password, reset it using the current inbox and
review linked sign-ins. These are consequences of retaining self-service recovery.

## Change an address

Before verification, the correct password and confirmation in a replacement
inbox suffice. After verification, use a signed-in session and the current
password. A provider-only account can set a password after proving access to
its current inbox through web Settings where supported. The staged first-password
challenge needs the same browser session. Otherwise contact support.

The current address stays active until confirmation. Settings shows the pending
address and lets the climber resend or cancel. The backend checks the user, exact
address, password version, prior proof, expiry and target availability under lock.
Only the latest change can succeed. It retains the account ID and provider links,
moves any enforced reservation, and retires outstanding verification and reset
links. Only a previously proven inbox receives an alert with the support address.
The alert is sent after commit with one in-process retry. Delivery is best effort
if SMTP remains unavailable or the backend restarts.

The backend handles `POST /auth/account-email`. Public resend uses a generic
response with a minimum delay. Status and cancellation require an authenticated
bearer. Requests store a hash of the secret, and cleanup removes expired rows
in batches of 1,000 on the refresh-token maintenance interval.

For website registration and resend, www calls the private
`/api/internal/auth/current-store/account-email/v1/deliver` command. It supplies
the visitor key from the trusted ingress and a timestamp. Only authenticated
service requests may supply that key. Public requests always use the backend's
own client detection. Both paths limit requests to 60 per minute per visitor
and verification messages to five per 15 minutes per address. A website request
without our zone's proof uses a separate limit per ingress hop or a shared
fallback when the hop is unknown. It cannot consume a proven visitor's budget.

## Before activation

Merging this change leaves verification and email changes off by default.
The app preview talks to production. Sign in with an existing test account and
check that Settings → Account shows the email under Edit profile without an
error. An idle account has no Change email row in legacy or drain mode. A
pending change can still be cancelled in drain mode.

## Rollout

1. Apply the generated migration and deploy compatible backend, web and app
   versions with `ACCOUNT_EMAIL_VERIFICATION` unset or `legacy`. Verify that
   iOS opens both confirmation paths in the browser after the updated association
   file propagates. Check older apps, the watch and a device with unsynced climbs.
   Older apps can show a generic error on HTTP 403. A new sign-in needs a
   compatible app or the website to finish verification.
2. Configure the backend's `BOARDSESH_WEB_URL` to the canonical HTTPS website
   (default `https://www.boardsesh.com`). Use a separate test origin and mail
   sink outside production. Check `SMTP_HOST`, `SMTP_PORT` (implicit TLS),
   `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM`, Redis and disabled SQL logging.
   Set `CURRENT_STORE_AUTH_BACKEND_ORIGIN` on www to the trusted HTTPS backend
   origin and configure the same dedicated `CURRENT_STORE_AUTH_RPC_SECRET`
   on both services, including for legacy website registration. Enable the
   Cloudflare origin proof transform and set `CLOUDFLARE_ORIGIN_PROOF_SECRET`
   on www before switching to required mode. Confirm the
   [visitor identity configuration](better-auth-web-password-delegation.md)
   distinguishes two unrelated clients. Test new, resent and expired messages
   in each supported sign-in mode.
3. Set `ACCOUNT_EMAIL_VERIFICATION=drain` on both services to record incoming
   evidence without enforcing the new password gate. Keep old policy settings.
   With a dedicated identity writer, select `private-registration-email-v1` before
   enforcement of the identity manifest or `private-account-email-v1` after it.
   Keep these grants throughout required and drain modes. Check the
   [capability contract](better-auth-credential-writer-capability.md) first.
4. Use the reviewed backend database target to import retained evidence. From
   `packages/backend` run `vp exec tsx src/scripts/account-email-proof.ts plan --confirm-host HOST`.
   Review the counts and use `apply` in place of `plan` to import. The import is
   idempotent. It checks consumed, UID-bound receipts for the same address
   issued during this account's lifetime. Purged or ambiguous history needs a
   fresh confirmation. Never infer proof from automatic timestamps.
5. Enable `ACCOUNT_EMAIL_VERIFICATION=required` on the backend then www in a
   coordinated cutover. Retire old workers before declaring enforcement.
   This overrides `EMAIL_VERIFICATION_ENABLED`. Staged www refuses old password
   verdicts without the address policy. Check a password account, each provider,
   recovery, cancellation, concurrent changes, address reuse and the old-inbox
   alert. Verify an existing device can still sync without signing in.
   Run the [activation checklist](#activation-checklist) before announcing the change.

## Activation checklist

Rehearse these steps in staging with `ACCOUNT_EMAIL_VERIFICATION=required`
on both services and two controlled inboxes. After the first sign-in,
log a climb so you can check the logbook after changing the address.

1. Register with a password → check your inbox for verification.
2. Tap Verify email → sign in to your logbook.
3. Open Settings → Account → Change email → see your current address.
4. Request a change → your new address appears as pending.
5. Confirm the new address → your previous inbox gets an alert.

Sign in with the new address and confirm the same logbook opens.
Publish the following in What's New only when the feature is active.

> Verify your email to protect your logbook. Signing in with Apple or Google verifies a matching address automatically.
>
> Change your email in Settings and keep your climbs.

## Rollback

For rollback switch www then the backend to `drain`. This stops new changes
and restores the prior password policy while outstanding confirmations still work.
Keep the new code, grants and schema through at least one hour after the last
new link was issued. Allow any longer-lived legacy and first-password flows to
finish before retiring their readers. Rehearse in staging first. No production
setting is changed by this migration.
