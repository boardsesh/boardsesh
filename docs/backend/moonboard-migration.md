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

`POST /account` delegates to an injected credential verifier. The production adapter uses the password grant verified against the current native app: one form-urlencoded POST to the pinned MoonBoard TLS token endpoint (`api-version=1.0`, `clientid=com.board.bs`, `granttype=password`), with redirects rejected, a 15-second timeout and a 64-KiB response cap. It accepts the server-returned access token only long enough to check its future expiry and verified string `Id`/`Username` identity; a name-identifier claim, when present, must match. Tokens are discarded. There are no automatic login retries. A caller cannot supply an account ID, access token, source URL, or database URL. Every login attempt is charged before provider access: one attempt per minute and three per hour per Boardsesh member and normalized hashed MoonBoard username. The existing Redis limiter shares budgets between backend instances, with the repository's per-instance memory fallback during Redis outages; a local sliding cooldown also prevents adjacent fixed-window retries.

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

Synthetic database tests accept only local `*_test` PostgreSQL databases with no URL overrides and isolate their tables in a unique temporary schema. No production migration or deployment is required to review this code.
