# Public share links on bse.sh

A link like `https://bse.sh/c/7Kp3mQ2x` points to a public Boardsesh destination. The code here is an example. Existing long links, search canonicals, sitemaps and [preview metadata](../web/og-smartlinks-roadmap.md) stay on www.

## Destinations

| Prefix | Public destination |
| --- | --- |
| `c` | Catalogue or Spraywall climb at the shared angle and board setup |
| `b`, `g` | Board or Spraywall, gym |
| `p`, `s` | Playlist, session recap |
| `u`, `t` | Climber profile, setter |

Invite links, private and unlisted content, signed monthly recaps, account flows and live session join codes keep their current URLs. Existing board and session QR payloads remain readable by older scanners.

## Request flow

1. A client with `short-share-links` enabled sends `POST /share-links` to the ordinary backend origin with a JSON body such as `{"path":"/playlists/<uuid>"}`. Only the supported public paths are accepted. The server checks current anonymous visibility and replies with `{"url":"https://bse.sh/p/<code>"}`. A code is a public reference, never proof of access.
2. PostgreSQL stores one opaque eight-character code per normalized JSONB destination. Concurrent inserts reuse the winner. Place UUIDs survive slug changes. Climb identity includes the setup and angle. Keep the mapping when visibility changes so no code can be reassigned.
3. The operating system can open an updated app directly. The app reads `GET /share-links/p/<code>` on the ordinary backend and validates the returned path. Gym lookups include a UUID for native routing. A first lookup needs a connection.
4. Browsers and preview crawlers receive a non-cacheable 302 to the current public www page. Both lookups recheck anonymous access. Unknown codes, mismatched prefixes and withdrawn destinations receive a generic 404. Query strings are never forwarded.

Clients keep the full URL when the feature flag is off or unknown, the device is offline or a lookup fails. Browser shares need a live user gesture, so they use the full URL if a code is still pending. Prewarming can issue a code before anyone taps Share. Never count issued codes or crawler requests as successful shares.

## First deployment

1. Keep the [client rollout](https://us.posthog.com/project/412845/feature-flags/1259266) at 0%. Let the [production workflow](production-deploy.md) migrate and deploy the backend from main. Confirm that both HTTP and WebSocket host restrictions are in the live revision before connecting DNS.
2. Save the current Namecheap host records and check forwarding aliases. Keep nameservers, MX, SPF and unrelated records intact. Attach `bse.sh` and `www.bse.sh` to the production Railway backend on port 8080. Add each exact ownership TXT supplied by [Railway](https://docs.railway.com/networking/domains/working-with-domains). Replace the parking URL redirect with an [apex ALIAS](https://www.namecheap.com/support/knowledgebase/article.aspx/10128/2237/how-to-create-an-alias-record/) and change the parking CNAME for www. Use each hostname's own Railway target. Confirm both certificates and the root redirect to `https://www.boardsesh.com/`.
3. Before distributing new native builds, verify both association files below return direct HTTPS 200 JSON. Compare the production signing identities with www and the release builds. The short domain grants URL handling only. If the signing keys change, update `ANDROID_APP_LINK_CERT_FINGERPRINTS` on both web and backend. [Android 11 and earlier](https://developer.android.com/training/app-links/verify-applinks) require every declared host to verify. Also check the [Apple association](https://developer.apple.com/documentation/xcode/supporting-associated-domains).
4. Use tester overrides with a compatible native build. Open each kind of link from Messages on iOS and Android, both cold and warm. Check the angle, sign-in return, offline retry, no-app browser fallback and actual chat preview. A public playlist made private should stop resolving. Verify an old long link and a session invitation still work.
5. Follow the [store release runbook](mobile-store-release.md). The release owner submits public iOS review. Enable the client rollout only after the supporting builds are available on both platforms and the smoke tests pass. Monitor lookup failures, rate limiting and latency.

```sh
curl -fsSi https://bse.sh/.well-known/apple-app-site-association
curl -fsSi https://bse.sh/.well-known/assetlinks.json
curl -sSI https://bse.sh/
curl -sSi https://bse.sh/graphql
```

The last request must return 404. Also verify a real code with GET and HEAD. Expect the same www Location and `Cache-Control: no-store` on both, and confirm the final page advertises its usual public preview.

## Rollback

Return the rollout to 0%. Keep serving previously issued codes, active DNS, the database table and the app association files. If reverting backend code, retain the restricted host dispatcher and visibility checks. Detaching the domain or restoring parking after launch breaks links already sent to climbers.
