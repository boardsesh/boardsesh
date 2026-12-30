# Publish Boardsesh on Connect IQ

Use [Garmin Connect IQ Store](https://github.com/boardsesh/boardsesh/actions/workflows/garmin-store.yml)
after the workflow lands on main. Pull requests and pushes run offline checks only.
Garmin's [submission flow](https://developer.garmin.com/connect-iq/submit-an-app/)
uses the [developer dashboard](https://apps-developer.garmin.com/). A draft in GitHub
does not send anything to Garmin.

## Prepare the account once

1. Sign in to the developer dashboard with the Boardsesh publishing account.
   Complete any pending profile, developer agreement and verification prompts.
   Check for an existing app before creating one. Confirm the account can upload.
2. Use the backed-up **store** signing key for the first listing and every
   update. The build compares its public key with `STORE_PUBLIC_KEY_SHA256`
   in [store.py](store.py). A mismatch blocks signing. Keep the app ID stable.
   The older [test sideload](https://github.com/boardsesh/boardsesh/pull/5690)
   used a different key. The new key cannot prove a safe update for that watch.
3. Restrict the [garmin-store environment](https://github.com/boardsesh/boardsesh/settings/environments)
   to branch `main` only. Do this **before** adding secrets. Use a dedicated SDK
   download account with no personal watch data. Set environment secrets
   `GARMIN_USERNAME` and `GARMIN_PASSWORD`. Never give PR jobs access.
4. Review the current SDK agreement using
   [connect-iq-sdk-manager v0.8.4](https://github.com/lindell/connect-iq-sdk-manager-cli/releases/tag/v0.8.4)
   (`connect-iq-sdk-manager agreement view`). Once the account owner approves it,
   set the environment variable `CIQ_AGREEMENT_HASH` to that exact hash.
   A changed agreement requires a fresh review.
5. The 1Password document and local `--key -` input contain raw PKCS#8 DER.
   With owner approval, base64-encode the verified backup once for the GitHub
   environment secret `GARMIN_DEVELOPER_KEY_BASE64`. Never print the key or
   paste it into a command, log or issue.
   A rehearsal needs only the SDK login and reviewed agreement.

## Build a candidate

Run the workflow on **main**. Leave the version blank to rehearse. Enter the
next dashboard version (for example `1.0.0`, at most 20 characters) to sign
and stage a GitHub draft.
The version labels the draft and release record. Enter it separately in Garmin.
Use the draft link in the run summary. Keep the draft private. A duplicate
version must be investigated before retrying, never overwrite a previous release.

The workflow downloads SDK 9.2.0 and the devices and fonts on a fresh Linux
runner. It runs every named Monkey C test on the fēnix 7 simulator before
exporting all models from the same Git revision. It checks the app ID, embedded
public key, signature fields, device part numbers, production URL and FIT resources.
Garmin validates the package on upload. No SDK files or login sessions are cached.

### Local build

Use the [SDK setup](README.md#1-install-the-connect-iq-sdk) with SDK 9.2.0,
all manifest devices, Python 3.10+, OpenSSL and bsdtar (libarchive-tools on Linux).
Start the simulator and wait for its window. Run from the repo root with a clean,
committed Garmin tree. For export, set `GARMIN_STORE_KEY_DOCUMENT` to the private
1Password document title or use `--key /path/to/store.der` for an existing DER file.
Never use the store key to run development builds on the test watch.

```bash
vp exec connectiq
vp exec python3 -m unittest discover -s garmin -v
vp exec python3 garmin/store.py verify
op document get "$GARMIN_STORE_KEY_DOCUMENT" | vp exec python3 garmin/store.py export 1.0.0 --key -
```

The rehearsal discards its key and package. Export writes
`garmin/bin/store-<version>-<short-sha>/`. The same five files go into the GitHub
draft. Check `release.json` for the source commit and models, read `tests.txt`,
and run `shasum -a 256 -c SHA256SUMS` in the downloaded directory before upload.

## Before submitting

1. Leave the older sideload installed on the owner's watch. Preserve queued
   ticks and resolve update safety with the owner under the
   [owner runbook](https://github.com/boardsesh/boardsesh/issues/7430).
   Use a separate test watch for the store build. Test pairing, navigation,
   offline logging, reconnect, account switching and FIT save and discard.
2. Confirm reviewers and intended users can see **Settings → Connected apps →
   Pair a Garmin watch**. The phone checks the `garmin-watch` feature flag. Coordinate
   access with the release owner. The build never changes the rollout.
3. In the developer dashboard choose the existing app for an update, or Upload
   an App for the first listing. Choose `boardsesh.iq` and enter the version
   from `release.json`. Check the developer name and Beta App choice before
   continuing. Garmin asks for listing details after it verifies the file.
   Confirm the app, supported devices and permissions match the candidate.
4. Use [listing.md](listing.md) as a starting point. Keep reviewer instructions
   separate. Supply real watch screenshots, a support contact and the current
   privacy link. Verify the preview and required disclosures before submission.
5. Submit only after release approval. Record the resulting listing URL, version,
   source SHA and digest with the draft. Keep the signing key for future updates.
