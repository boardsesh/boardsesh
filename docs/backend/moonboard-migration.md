# Once-off MoonBoard migration admission

Bearer-authenticated routes under `/api/moonboard-migration` use the authenticated Boardsesh member. JSON bodies are capped at 4 KiB, unknown properties and query parameters are rejected, and responses use `Cache-Control: no-store`.

| Route | Body | Result |
| --- | --- | --- |
| `POST /account` | `{ "username": "…", "password": "…" }` | Verify the provider identity and encrypt/store credentials; no import is requested. |
| `DELETE /account` | `{}` or empty | Cancel unfinished requests and remove credentials and mapping. |
| `POST /request` | `{}` or empty | Explicitly authorize one import of the currently linked account's logbook, favourites and lists. |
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

Admission serializes per member, then locks mapping, credential, and job rows in that order. The worker uses the same mapping/credential order at commit. Both use `md5(encrypted_username || ':' || encrypted_password || ':' || linked_at::text)` for the credential generation. Cancellation clears owner/lease and changes state, so a stale worker's request/owner/generation/state fence fails. Status never returns stored credentials, raw worker errors, source records, account identifiers, or logbook, favourite or list contents.

## Favourites and lists

One consent covers the climber's logbook, favourites and lists. The companion worker may pass `applyMoonBoardLogbook` a `lists` section next to the logbook (`packages/db/src/moonboard/lists.ts`). A snapshot without one imports the logbook alone, exactly as before, so an older worker keeps working. With one, favourites and lists are written in the same transaction as the logbook: the caller's `beforeCommit` completes the job, and a dry run rolls all of it back.

- **Favourites.** The list named `_mn_favourites_hidden` becomes Boardsesh favourites, each at the angle it was saved at. A climb the climber already hearted, at any angle or under an older alias uuid, keeps its heart as it is.
- **Lists.** Every other list becomes a playlist on the `moonboard` board type, owned by the climber, with no layout (it shows on every MoonBoard layout, like a synced circuit). It is private: `is_public = false` and no audience row, the same as the JSON circuit import, so only the owner sees it until they share it. The name is the list name, trimmed and cut to the playlist limit of 100 characters; the description is the list's, cut to 500, or none. Climbs keep the list's order. An empty list becomes an empty playlist.
- **Joining.** An item joins a climb the way a logbook row does: the problem id's catalogue uuid, followed through `board_climb_aliases` to its canonical climb, which must exist on the hold setup's layout with statistics at the item's angle. The angle comes from the item's hold setup and configuration id (`SETUP_CONFIGURATION_ANGLES` in `identity.ts`, taken from the MoonBoard catalogue). An item that does not join (an unknown problem, setup or configuration, or a climb without statistics at that angle) is counted as `unmatched` and skipped. It does not hold the job: a list is a set of bookmarks, and one bookmark the catalogue cannot place should not cost the climber their logbook. Malformed list data does hold the job, with nothing written: unknown response keys, a count that does not match the rows (or above 20,000), wrong field types, a list whose rows disagree on its name, an empty-list row next to items, a repeated item, or two favourites lists.
- **Receipts and re-runs.** `moonboard_list_receipts` records each list made into a playlist (member, account, list id, playlist uuid). `moonboard_list_item_receipts` records each matched item (member, account, list item id, climb, angle). A re-run, or a later snapshot of the same account, adds only items without a receipt. It never duplicates a favourite, playlist or playlist climb, never re-adds a list item whose heart or climb the climber removed, never recreates a playlist they deleted, and never renames or reorders anything. Receipts are per MoonBoard list item, so a problem removed and saved again on MoonBoard arrives as a new item. New items for an imported playlist go after its last climb. Imported playlists get a fresh uuid; the receipt is how a later run finds them, so no uuid can be claimed ahead of the import. Unmatched items get no receipt, so a later run can still place them once the catalogue has them. Receipts outlive the favourites and playlists they describe and are kept when credentials are removed.
- **Counts.** The writer's result gains `lists: { count, favouritesAdded, playlistsCreated, playlistItemsAdded, unmatched }`, present only when the snapshot carried lists. `GET /status` returns no counts, so it is unchanged.
- **Timestamps.** Favourites, playlists and playlist climbs are stamped with `clock_timestamp()`, not the transaction start, so rows written after a long logbook still fall inside the offline sync's stability window.
- **Known gaps.** The import does not recompute playlist grade bands; the daily refresh in [playlist grade summaries](../data/playlist-grade-summaries.md) fills them in. Favourites are inserted without the per-climb favourite lock Boardsesh's heart button takes, because one advisory lock per heart would overrun the lock table on a long list; a heart tapped on the same climb during the import can leave a second angle row, which the next tap clears.

### Attention reasons

`import.reason` is `null` unless `status` is `needs-attention` and the stored error is exactly one of two values the member can fix by relinking:

| `reason` | Meaning |
| --- | --- |
| `credentials_rejected` | The companion worker could not sign in with the saved password. |
| `credential_unreadable` | The saved credentials could not be read. |

Every other stored error, and any variant of these two (different case, extra text), reads as `null`; the stored text never leaves the database. The value is chosen in SQL, so raw error text is not selected at all.

Relinking with new credentials (`POST /account`) cancels the `needs-attention` request, which clears its error, and rotates `linked_at`, so the next `POST /request` gets a fresh request ID and a new credential generation that the companion worker has not refused. A `complete` import still cannot be requested again.

Synthetic database tests accept only local `*_test` PostgreSQL databases with no URL overrides and isolate their tables in a unique temporary schema. No production migration or deployment is required to review this code.
