# Boardsesh Links

See a shared board, climb or playlist without leaving the thread. This community app is made by Boardsesh and uses its public catalogue. It is independent of Kilter.

- Share a public Boardsesh link, including a `bse.sh` short link, in a new post or comment. The app replies with just the smartlink image. A climb link keeps its selected board size, hold sets and angle, including when shared as a short link. If it cannot attach the image, it stays silent.
- Share a Kilter portal climb in a new post. The automated reply includes a **View climb** link to Boardsesh via `bse.sh` (or the full Boardsesh URL if shortening fails) and a graphic when available. It ignores portal links in comments.
- Include `[no bot]` in your post or comment to opt out. A post opt-out also covers comments under that post.

Only single, unambiguous links qualify. Public cards cover catalogue and spray climbs, playlists, setter and climber profiles, unsigned monthly recaps, session recaps, public session invitations, daily activity, gyms, boards and spray walls. A session invitation needs an explicitly public session. Daily cards need public activity and a public board for board-specific groups. The app skips signed links, access tokens and unlisted content. A climb graphic uses the angle in the link and shows a grade only when the catalogue has one for that angle. A Kilter portal preview shows the smallest compatible board and the required hold sets. Check both dimensions and the kicker before trying the climb. A wider wall can also be shorter.

## Moderator controls

Replies are off by default. Enable images in comments in Mod Tools and turn on replies in the installed app settings. You can disable images separately. With images off, only Kilter portal posts can receive a text reply. Turn off replies to pause the app.

## Fetch Domains

- `api.boardsesh.com` serves the [public preview API](https://docs.boardsesh.com/en/developers#kilter-previews). Boardsesh maintains the climb catalogue and draws the same Aura diagrams used for link previews on the web. The shared link contains neither the holds nor the grade at the shared angle. The app needs this service to resolve them.

The app requests `GET /v1/previews/share` with a public page path and uses the matching `GET /v1/previews/share.jpg` for the graphic. These endpoints check the public listing and anonymous card permissions on every request. The web renderer draws daily groups using the daily ID and the Reddit image variant. The API checks visibility again before returning the JPEG. For a pasted short link, the path is `/share-links/{prefix}/{code}`. The app never fetches `bse.sh` directly.

Only Kilter portal links use `/v1/previews/kilter` with a public climb UUID and angle. Live portal replies use an empty `POST` to create or reuse a short link for the smallest compatible setup. Read-only previews use `GET`. The app checks the returned climb, layout and links. The matching graphic comes from `GET /v1/previews/kilter.jpg`.

For both JPEG routes the app verifies the exact image URL from the API, then adds `surface=reddit` to request a graphic without the Boardsesh logo or wordmark. When images are enabled, Reddit’s media service uploads the graphic. All requests use fixed API routes without credentials. The app never fetches the URL somebody pasted.

[Example metadata](https://api.boardsesh.com/v1/previews/kilter?uuid=9c148ce710184d489401fc7c17caee4c&angle=35) · [Example JPEG](https://api.boardsesh.com/v1/previews/kilter.jpg?uuid=9c148ce710184d489401fc7c17caee4c&angle=35&surface=reddit) · [OpenAPI](https://api.boardsesh.com/v1/openapi.json)

## Data use

The app checks posts and comments inside Reddit. A path may contain a public profile ID, setter name, board or gym slug, climb setup, playlist or session ID, daily date, board and tick IDs, or a recap month, time zone and board filter. It does not send Reddit usernames, post IDs, comment IDs or surrounding text to Boardsesh. It stores a temporary marker keyed by the Reddit post or comment ID for 24 hours to avoid duplicate replies. It never messages users or takes moderation actions.

[Terms of use](https://github.com/boardsesh/boardsesh/blob/main/integrations/kilter-links/TERMS.md) · [Privacy policy](https://github.com/boardsesh/boardsesh/blob/main/integrations/kilter-links/PRIVACY.md) · [Support](mailto:support@boardsesh.com)
