# Deploy Boardsesh Links

[Reddit app](https://developers.reddit.com/apps/boardsesh-links) · [Developer test community](https://www.reddit.com/r/boardsesh_links_dev/) · [Moderator instructions](../../integrations/kilter-links/README.md)

The integration lives in `integrations/kilter-links`. Its independent pnpm workspace keeps Devvit dependencies out of the app and mobile lockfile. Run these commands from that directory.

```sh
vp install --frozen-lockfile
vp exec tsrs --noEmit
vp exec vitest run --reporter=agent
node src/preview.ts 'https://portal.kiltergrips.com/search/climbs?angle=35&climbUuid=e5de1310-b226-42f8-a2e0-96c32454f2f4'
```

Replay a public playlist or setter link too. Verify that `/v1/previews/share?path=%2Fsetter%2FMatthiashas` returns a matching public graphic and that signed or unlisted links are skipped. Check a public invitation and a daily activity card, then confirm an unlisted session and a private tick both return 404.

The CLI uses GET and never creates short codes. The preview reads public Boardsesh data without using Reddit credentials. Pass a Boardsesh Kilter `/view/` URL to see the image-only payload. Original and Homewall links accept compact and dashed UUIDs. The app never fetches a user-supplied URL. The [public preview API](../integrations/partner-api.md#public-kilter-link-previews) returns Open Graph metadata at the shared angle, even when the webpage uses a different canonical angle.

After deployment, send an empty `POST /v1/previews/kilter?uuid=9c148ce710184d489401fc7c17caee4c&angle=35` on the partner API. Confirm the returned `shortUrl` redirects to the same public climb and angle as `url`. Replay the short link in the CLI and verify the image-only payload. If issuance fails, the app uses the validated full permalink. Only the API host needs Reddit fetch approval.

## Before requesting a domain review

1. Deploy the partner API and [developer guide](https://docs.boardsesh.com/en/developers#kilter-previews) first. Check that the [OpenAPI document](https://api.boardsesh.com/v1/openapi.json) lists the four preview routes. Run the preview above and check that the returned image opens as a 1200 × 630 JPEG. The `partner-climb-images` flag controls the graphic. When off, metadata has a null image and the JPEG returns 404.
2. Check the app details on Reddit for the [terms](../../integrations/kilter-links/TERMS.md) and [privacy policy](../../integrations/kilter-links/PRIVACY.md). Link the exact reviewed revision on GitHub. Update these links when the policy changes.
3. Confirm that the app README’s **Fetch Domains** section and the single domain in `devvit.json` match. The [HTTP Fetch policy](https://developers.reddit.com/docs/capabilities/server/http-fetch-policy) applies to private uploads too.

## Private builds

1. Pull requests run the isolated tests, type check and bundle without a deployment secret.
2. Once merged, select **Actions → Kilter Links → Run workflow → main**. The upload job uses the `kilter-links` GitHub environment, restricted to branch `main`. Only the upload step receives `DEVVIT_AUTH_TOKEN`. Keep the app name and registered test subreddit in `devvit.json` to avoid invoking the CLI's first-time app wizard.
3. Check the uploaded version with `vp exec devvit view boardsesh-links`. The workflow uploads a private version. To update the test install, run `vp exec devvit install r/boardsesh_links_dev boardsesh-links@VERSION` with that version. Verify with `vp exec devvit list installs r/boardsesh_links_dev`. Reinstall a previously verified version to roll back.
4. For a credential rotation, have the app owner use `vp exec devvit login` locally. Verify that the GitHub environment only accepts the main branch. Set its secret with `gh secret set DEVVIT_AUTH_TOKEN --repo boardsesh/boardsesh --env kilter-links < "$HOME/.devvit/token"`. This is an account credential. Never log it, place it in the app directory or expose it to pull requests.

## Verify the live integration

Uploading requests [HTTP Fetch approval](https://developers.reddit.com/docs/capabilities/server/http-fetch) for `api.boardsesh.com`. Check **Domain exceptions** in [Developer Settings](https://developers.reddit.com/apps/boardsesh-links/developer-settings). Even a private install cannot look up climbs while the request is pending. Wait for approval before testing live links.

The [demo thread](https://www.reddit.com/r/boardsesh_links_dev/comments/1ynpmhe/whiteshirt_at_35_kilter_link_preview_test/) in r/boardsesh_links_dev is public. It shows two saved examples. A private Devvit upload does not make the subreddit private. Check visibility and obtain permission for the intended audience before enabling replies or posting. Leave replies paused between tests.

For an authorized live test, enable replies and images. Share a new Kilter portal post and check for a web link plus a graphic. Add a Boardsesh climb URL in a comment and check for an image alone. Inspect `vp exec devvit logs boardsesh_links_dev --since 10m` for trigger failures. Use only public climb links in a public test.

## Release boundaries

The app accepts only r/boardsesh_links_dev and r/kilterboard. Verify text, image display, opt-out, duplicate delivery and disabling in the test community first. A reply may be missed after a timeout because the app claims each source before writing. It skips items older than 15 minutes and never backfills.

A private build cannot activate r/kilterboard. Before a rollout, confirm the pilot with moderators, provide app-specific privacy and terms links, and request Reddit review of external links and HTTP access under the [Devvit rules](https://developers.reddit.com/docs/devvit_rules). Request [Public Limited distribution](https://developers.reddit.com/docs/guides/launch/launch-guide) for r/kilterboard. A moderator with Everything permissions can install an approved version from the app page and enable the reply setting. The workflow does not submit for review, install on r/kilterboard or change any settings.
