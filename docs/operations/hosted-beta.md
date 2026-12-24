# Private beta videos

The pilot starts **off**. A signed-in climber on a supported iOS or Android build can open
**Add beta video → Your private videos** on a climb, select a portrait clip, watch it after processing and delete it.
The clip belongs to its uploader. Uploading never logs a tick, publishes a beta link or
adds a clip to a feed. Existing links and the web experience keep working.

## How the pilot works

1. GraphQL in `packages/backend` checks authentication, rollout access and climb visibility.
   Migration `0390_hosted_beta_videos` stores the owner, climb, angle, mirror setting, byte count,
   status and cleanup deadline in Postgres. Media and signed URLs stay out of Postgres.
2. The phone sends 8 MiB parts through the Worker straight to multipart R2 storage.
   The Worker checks each part's expected length. Upload grants last one hour.
   Resume requests fresh grants and keeps completed ETags while the private video list remains open.
   After leaving the list, delete an incomplete upload and start again.
3. A Durable Object per video completes the parts, checks the stored size and dispatches
   only the ID to a Queue. An alarm retries a failed dispatch after 15 seconds.
   Two queue consumers can run concurrently. Each job starts a Cloudflare Container
   with temporary transfer URLs, runs FFmpeg and stops the container.
4. The encoder validates the file, strips metadata, converts HDR to SDR and writes relative
   HLS playlists, four-second MPEG-TS segments and a JPEG poster. Renditions go up to
   360, 720 and 1080 pixels wide, without upscaling. A high frame rate source keeps up to
   60 fps on its largest rendition. Each attempt uses a fresh output directory.
5. GraphQL grants playback only to the owner while they can still see the climb. The player
   gets a five-minute bearer URL covering the output directory. Anyone holding that URL
   can fetch its files until expiry or removal. Never paste grants into logs, traces or tickets.
   Retry playback to refresh an expired URL.

The pilot uses **one Worker** for control, transfer and playback. It has both private bucket
bindings. Upload, encoder input, encoder output and playback grants have separate signed
roles. A playback request never needs the encoder running. Separate the public delivery
surface and its permissions before introducing public sharing or caching.

### Pilot limits

- One unfinished upload per account, ten starts per day and twenty retained clips.
- Portrait MP4 or MOV, H.264 or HEVC, up to 60 seconds and 250 MiB. Trim before selecting.
- Playback starts muted. The native player handles seeking and sound.
- Manage all private videos from any accessible climb to remove an incomplete clip or a
  clip on a wall whose access has changed. Losing access prevents new playback grants.

## Run it on your machine

`dev:video` and the backend can run independently of the app. For the phone steps,
use the native release branch containing [the video client](https://github.com/boardsesh/boardsesh/pull/9043).

`vp run dev:video` runs the real Worker, storage, queue and FFmpeg encoder locally. A 20-second
clip is ready to watch about 20 seconds after upload. You need Docker running, and Tailscale with
HTTPS certificates turned on for your tailnet, because every hop requires HTTPS that a phone
already trusts.

1. Run `vp run dev:video` and leave it open. The first run builds the encoder image.
2. In a second terminal, run the first command it prints. It loads
   `.boardsesh/video/backend.env`, then starts the database, backend and web app.
   In a third, run the second one to start Metro. Use the address from the
   `[dev] Backend:` line, because the port and HTTPS depend on your machine.
3. Sign in as `test@boardsesh.com` / `test`. For another local account, restart step 1 with
   `-- --user <user id>`.
4. Turn on **Private beta videos** in **Settings → Developer → Feature Flags**, open a climb,
   then tap **+** on **Beta Videos**.

The app must be a build that includes `expo-video`. Clips, the certificate and the shared secret
stay in `.boardsesh/video`, which git ignores. Delete that folder to start clean. Local settings
come from `infra/video/wrangler.json` and `infra/video/encoder/Dockerfile` on every start, so
restart after changing either.

A clip stuck on **Preparing your video…** means the encoder could not reach the Worker. Check
the `dev:video` output for `Encoder unavailable`.

## Rollout

**Deploy the backend first.** Leave `HOSTED_BETA_ENABLED` unset or false. No new
secret or mobile release is required for this step.
The [production workflow](../../.github/workflows/production-deploy.yml) runs database
migrations before deploying the Railway backend. The Cloudflare job applies the bucket
definitions with the existing Production account ID and API token. The
[encoder workflow](../../.github/workflows/hosted-beta-video.yml) only builds and tests
the image on pull requests. A merge leaves the video Worker and encoder undeployed.

Before activating the pilot, check the following on the deployed revision.

1. Confirm migration `0390_hosted_beta_videos` and the Railway deployment succeeded.
   Check that the cleanup job registered and that a signed-in query for
   `{ hostedBetaEnabled }` returns `false`.
2. Check the Cloudflare log for `skipping R2 buckets`. A missing account ID or
   missing R2 permissions can leave that job green. Verify `boardsesh-beta-sources`
   and `boardsesh-beta-playback` exist and neither has a custom domain or public
   r2.dev access. The source bucket expires completed objects under `uploads/`
   after seven days as a backstop.

**Activate separately.** The pilot needs one new shared secret, three ordinary backend
settings and a mobile flag. The secret authenticates the backend to the Worker and signs
media grants. Store it only as a Worker secret and a Railway backend secret. The
Cloudflare deployment token stays separate. No R2 credentials belong in the app or backend.

Use an account with [Cloudflare Containers](https://developers.cloudflare.com/containers/get-started/)
enabled, Docker running and Wrangler authenticated to the intended account.

1. If bucket setup failed or was skipped, check the account ID and R2 permissions, then
   review the [zone plan](cloudflare.md) with `vp run cf:apply`. Inspect the complete plan
   before a manual `vp run cf:apply -- --apply`, which applies zone-wide changes.
2. From the repo root, check the pinned Wrangler build. This builds the Linux image locally.
   The [Wrangler manifest](../../infra/video/wrangler.json) owns the Worker, custom domain,
   Queue producer and consumer, retry settings, SQLite Durable Object and container image.

   ```sh
   vp dlx wrangler@4.177.0 deploy --config infra/video/wrangler.json --dry-run
   ```

3. On first deployment, [list queues](https://developers.cloudflare.com/workers/wrangler/commands/queues/)
   and create only the missing names, including the dead letter queue. Deploy the Worker.
   Set the secret interactively to a fresh, random value of at least 32 characters.
   Requests fail closed until it is set. Keep the same value in the backend secret store.
   Later code changes require only the deploy command.

   ```sh
   vp dlx wrangler@4.177.0 queues list
   vp dlx wrangler@4.177.0 queues create boardsesh-beta-failures
   vp dlx wrangler@4.177.0 queues create boardsesh-beta-encode
   vp dlx wrangler@4.177.0 deploy --config infra/video/wrangler.json
   vp dlx wrangler@4.177.0 secret put HOSTED_BETA_SERVICE_TOKEN --config infra/video/wrangler.json
   ```

4. On the Railway backend set
   `HOSTED_BETA_WORKER_URL=https://video.boardsesh.com`, the shared `HOSTED_BETA_SERVICE_TOKEN`,
   `HOSTED_BETA_USER_IDS` to a comma-separated list of tester account IDs, and
   `HOSTED_BETA_ENABLED=true`. Deploy the settings and check that the tester receives
   `hostedBetaEnabled: true` over GraphQL. An empty list, missing configuration or
   disabled switch denies access.
5. Install a new native build containing `expo-video`. Enable the default-off `hosted-beta`
   PostHog flag for the same testers. Older binaries without ExpoVideo hide the feature,
   including after an OTA update. Keep the cohort small until the phone checks below pass.

### Phone checks

1. With the flag off, open Add beta video and check the existing link flow.
2. Enable one tester. Open Your private videos and upload a portrait clip larger than 8 MiB.
   Pause and resume it. Scroll past the playing clip to check that playback stops.
3. Play the processed clip on iOS and Android. Check rotation, sound, seeking and retry.
4. Switch accounts and verify that the clip disappears. Check a revoked wall too.
5. Return to the owner, delete the clip and verify that playback files disappear from R2.

## Recovery and rollback

Turn off `HOSTED_BETA_ENABLED` to deny new uploads, completion and playback grants.
Disable the mobile flag to hide the controls. Existing signed links still work until expiry
or object removal. Keep the Worker, service token and backend cleanup job running so
queued work can finish and account erasure still works. The delete mutation checks
ownership independently of the rollout switches.

- Check queue age and `boardsesh-beta-failures` for infrastructure errors. Each job gets
  at most four encode attempts. A 12-minute alarm recovers lost work. Unsupported input
  fails immediately. Verify the Worker and image, then ask the tester to replace a failed clip.
- The Worker aborts unfinished uploads after 24 hours and sweeps sources and unused
  renditions one day after processing. The backend rechecks processing after an hour,
  marks failed uploads for removal after seven days and runs cleanup every five minutes.
- Owner deletion, account erasure and climb deletion detach the database row. Cleanup
  retries until Cloudflare confirms removal. The Durable Object retains a deletion marker
  and runs a second sweep for late writes. If R2 is unavailable, the sweep retries every
  five minutes. Check backend `[HostedBeta]` warnings if rows linger.
- Watch container runtime, backlog, R2 bytes and operations during the pilot. The
  [instance](https://developers.cloudflare.com/containers/platform/limits/) is `standard-3`
  with 2 vCPUs and 8 GiB. Each attempt has a ten-minute request timeout. Local tests
  give no guarantee of live throughput or monthly spend.

## Local verification

```sh
vp run typecheck:video-worker
vp test run --project scripts scripts/__tests__/hosted-beta-worker.test.ts scripts/cloudflare-apply.test.ts scripts/dev-video.test.ts --reporter=agent
vp test run --project backend hosted-beta.test.ts --reporter=agent
vp exec python3 -B -m unittest discover -s infra/video/encoder -v
```

On the native release branch, also run `vp test run --project mobile hosted-beta --reporter=agent`.

The Worker tests simulate bindings and container transfers. The Python tests exercise
FFmpeg and ffprobe. The [encoder CI job](../../.github/workflows/hosted-beta-video.yml)
runs those tests in the deployed image using synthetic footage with networking disabled.
