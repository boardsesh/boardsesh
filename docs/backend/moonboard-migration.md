# Once-off MoonBoard migration admission

Bearer-authenticated routes under `/api/moonboard-migration` use the authenticated Boardsesh member. JSON bodies are capped at 4 KiB, unknown properties and query parameters are rejected, and responses use `Cache-Control: no-store`.

| Route | Body | Result |
| --- | --- | --- |
| `POST /account` | `{ "username": "…", "password": "…" }` | Verify the provider identity and encrypt/store credentials; no import is requested. |
| `DELETE /account` | `{}` or empty | Cancel unfinished requests and remove credentials and mapping. |
| `POST /request` | `{}` or empty | Explicitly authorize one import of the currently linked account. |
| `GET /status` | empty | Link state and request ID, state, requested/completed timestamps and an attention `reason` only. |
| `POST /cancel` | `{}` or empty | Cancel unfinished requests and revoke worker leases. |

The existing `/api/moonboard-import` CSV import is unchanged. These routes do not enqueue provider-sync jobs or discover accounts. MoonBoard is excluded from Aurora's periodic scheduler by a positive provider allowlist.

`POST /account` delegates to an injected credential verifier. It checks the login with MoonBoard once (no redirects, a 15-second timeout and a 64-KiB response cap), keeps only the verified account identity, and discards anything else MoonBoard returns. There are no automatic login retries. A caller cannot supply an account ID, access token, source URL, or database URL. Every login attempt is charged before provider access: one attempt per minute and three per hour per Boardsesh member and normalized hashed MoonBoard username. The existing Redis limiter shares budgets between backend instances, with the repository's per-instance memory fallback during Redis outages; a local sliding cooldown also prevents adjacent fixed-window retries.

## Credential key

MoonBoard credentials have their own encryption key, `MOONBOARD_CREDENTIALS_SECRET`. They are never encrypted with the shared `AURORA_CREDENTIALS_SECRET`, and the companion worker that decrypts them needs only the MoonBoard key.

- The backend must have `MOONBOARD_CREDENTIALS_SECRET` set before `POST /account` can link an account. Without it the route answers 503 with `Retry-After: 60` before charging a login attempt or contacting MoonBoard, and logs one line naming the variable. The other routes do not need it.
- It must differ from `AURORA_CREDENTIALS_SECRET`. A value equal to the shared key (or to the shared key's development default) is refused the same way as a missing one, and so is a value with leading or trailing whitespace, so the backend and the companion worker cannot derive different keys from one stored value. There is no generated fallback.
- The format matches the shared helpers: AES-256-GCM, a PBKDF2-SHA256 key (100,000 iterations), and base64 of IV + auth tag + ciphertext. `@boardsesh/crypto` exposes `encryptMoonBoardCredential` / `decryptMoonBoardCredential`, built on `encryptWithSecret` / `decryptWithSecret`.
- `packages/backend/.env.development` carries a public development value (`MOONBOARD_DEV_KEY` in `@boardsesh/crypto`). It is accepted only when `NODE_ENV` is `development`; deployed hosts leave `NODE_ENV` unset or set it to `production`, so a copied development file is refused. The real key lives in the operator's secret store.
- Rotating the key makes every stored MoonBoard credential unreadable; members relink.

## Admission

Linking or replacing credentials rotates `linked_at` and cancels unfinished consent. Only `/request` creates a job. Concurrent/repeated pending, running, or retryable requests return the same request ID; requesting after cancellation or attention creates a new ID. A completed `(member, verified MoonBoard account)` cannot be restarted, including after unlinking, account switching, or relinking. Completion and source receipts are retained when credentials are removed.

Admission serializes per member, then locks mapping, credential, and job rows in that order. The worker uses the same mapping/credential order at commit. Both use `md5(encrypted_username || ':' || encrypted_password || ':' || linked_at::text)` for the credential generation. Cancellation clears owner/lease and changes state, so a stale worker's request/owner/generation/state fence fails. Status never returns stored credentials, raw worker errors, source records, account identifiers, or logbook contents.

### Attention reasons

`import.reason` is `null` unless `status` is `needs-attention` and the stored error is exactly one of two values the member can fix by relinking:

| `reason` | Meaning |
| --- | --- |
| `credentials_rejected` | The companion worker could not sign in with the saved password. |
| `credential_unreadable` | The saved credentials could not be read. |

Every other stored error, and any variant of these two (different case, extra text), reads as `null`; the stored text never leaves the database. The value is chosen in SQL, so raw error text is not selected at all.

Relinking with new credentials (`POST /account`) cancels the `needs-attention` request, which clears its error, and rotates `linked_at`, so the next `POST /request` gets a fresh request ID and a new credential generation that the companion worker has not refused. A `complete` import still cannot be requested again.

## The `moonboard-logbook-import` flag

`server.ts` sends these routes through `handlers/moonboard-migration-gate.ts`. The import is open only while the whole-service flag `moonboard-logbook-import` is on **and** `MOONBOARD_CREDENTIALS_SECRET` is usable (see "Credential key"). Closed, `POST /account` and `POST /request` answer `503 { "error": "MoonBoard logbook import is not open yet", "code": "moonboard_import_closed" }` with `Cache-Control: no-store`, before the body is read or anything is stored. `GET /status`, `POST /cancel` and `DELETE /account` always reach the handler, so a member can always see and remove a link. The flag is evaluated for the fixed id `system:moonboard-logbook-import`, `FEATURE_FLAG_OVERRIDES` decides it in every environment, and it fails closed (see [feature-flags.md](../operations/feature-flags.md)).

`GET /status` answers 200 whether the import is open or not, so the gate adds `"importOpen": true | false` (the same decision) to every 200 answer of these routes. Error answers are unchanged. The app treats a missing `importOpen` (an older server) as closed.

## The app

The app reads the same key per climber (`useMoonBoardLogbookImportEnabled`). With it off, nothing below shows and the MoonBoard card keeps "Request your data". With it on, the app still offers nothing new until `GET /status` says `importOpen: true`: a tester override, a cohort or a partial rollout can turn the app's copy on ahead of the backend's.

- **The invite.** `MoonBoardImportInviteGate` opens `/moonboard-import?source=invite` once for a signed-in climber whose active board is a MoonBoard, from the tabs, on a launch that did not come in through a link, after the first-run walkthrough, and not on a launch that showed the first-board picker ("Where do you climb?"), so a newcomer who just picked a MoonBoard is asked next launch. It stands down on the QA and recovery prompts' routes, and they on its. Before it opens it reads `GET /status`. `importOpen` not `true` skips the launch and records nothing, so the invite is still owed once the backend opens. An account that already linked or asked for an import is recorded as invited and not asked. A status it cannot read (an older server answering 404, no signal) skips that launch and keeps the invite owed.
- **Once only.** The record is `moonboardImportInviteSeenBy` in the synchronous settings store, the account ids invited on this install (newest 20), written before the invite opens, so "Not now", a link or a force-quit all count. It survives sign-out. Another install learns from the status read above, so an account that linked anywhere is never asked again; one that only said "Not now" elsewhere is asked once more on a new install.
- **The screen.** `/moonboard-import` takes a MoonBoard email or username and password and calls `POST /account`. That only links; the climber then taps "Copy everything over" for `POST /request`. The copy tells the climber what they get: their logbook, their favorites, and their lists as playlists. The status query polls every 30 s while an import is pending, running or retryable. The password lives in screen state only, is cleared as soon as the link call answers, is never logged or sent to analytics, and is not held by a React Query mutation.
- **Closed.** While `importOpen` is not `true`, the screen says "not switched on yet" in place of the login form or the Copy button. An import already under way, or done, still shows, and a linked climber can still unlink.
- **Sign in again.** When the latest import is `needs-attention` with `import.reason` `credentials_rejected` or `credential_unreadable`, the screen says "MoonBoard didn't accept your saved password. Enter it again to copy your climbs." over the login form. Both reasons get the same words. A successful link is followed by `POST /request`, since the climber asked for this copy already; a wrong login asks for nothing. A `needs-attention` import without a reason keeps the plain "try again".
- **Errors.** 422 → "MoonBoard didn't accept that… try again in a minute", with Connect off for 60 s, the backend's one login check per member per minute, so a quick retype is not answered "Too many tries"; 429 and the MoonBoard-unreachable 503 → wait the `Retry-After` minutes, with Connect off until then; `moonboard_import_closed`, the missing-key 503 ("MoonBoard account linking is not available yet") or 404 → "not switched on yet", and the screen reads the status again; 409 → "connect first"; 401 → "sign in again"; anything else → "try again". A server message is never shown.
- **Connected apps.** Once `importOpen` is `true`, the MoonBoard card shows a status pill and one button into the same screen ("Bring it all over", "Copy everything over", "See progress", "Manage link") in place of "Request your data". Until then "Request your data" stays; a climber who already linked or asked also gets the button, so they can see or remove their link. The CSV import stays.

Synthetic database tests accept only local `*_test` PostgreSQL databases with no URL overrides and isolate their tables in a unique temporary schema. No production migration or deployment is required to review this code.
