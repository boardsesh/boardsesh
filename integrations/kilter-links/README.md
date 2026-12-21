# Boardsesh Links

See a Kilter climb without leaving the thread. This community app is made by Boardsesh and uses its public catalogue. It is independent of Kilter.

- Share a Boardsesh Kilter climb in a new post or comment. The app replies with just the smartlink image. If it cannot attach the image, it stays silent.
- Share a Kilter portal climb in a new post. The app replies with a Boardsesh link and a graphic when available. It ignores portal links in comments.
- Include `[no bot]` in your post or comment to opt out. A post opt-out also covers comments under that post.

Only single, unambiguous links qualify. The graphic uses the angle in the link and shows a grade only when the catalogue has one for that angle. The diagram shows the full layout and may be larger than your gym's wall.

## Moderator controls

Replies are off by default. Enable images in comments in Mod Tools and turn on replies in the installed app settings. You can disable images separately. With images off, only Kilter portal posts can receive a text reply. Turn off replies to pause the app.

## Fetch Domains

- `api.boardsesh.com` serves the [public Kilter preview API](https://docs.boardsesh.com/en/developers#kilter-previews). Boardsesh maintains the climb catalogue and draws the same Aura diagrams used for link previews on the web. The shared link contains neither the holds nor the grade at the shared angle. The app needs this service to resolve them.

The app requests `GET /v1/previews/kilter` with only a public climb UUID and angle. It checks the returned climb, layout and links. When images are enabled, Reddit's media service uploads the matching `GET /v1/previews/kilter.jpg` graphic from the same host. Both requests use fixed paths. Neither requires credentials. The app never fetches the URL somebody pasted.

[Example metadata](https://api.boardsesh.com/v1/previews/kilter?uuid=9c148ce710184d489401fc7c17caee4c&angle=35) · [Example JPEG](https://api.boardsesh.com/v1/previews/kilter.jpg?uuid=9c148ce710184d489401fc7c17caee4c&angle=35) · [OpenAPI](https://api.boardsesh.com/v1/openapi.json)

## Data use

The app checks posts and comments inside Reddit. It does not send Reddit usernames, post IDs, comment IDs or surrounding text to Boardsesh. It stores a temporary marker keyed by the Reddit post or comment ID for 24 hours to avoid duplicate replies. It never messages users or takes moderation actions.

[Terms of use](https://github.com/boardsesh/boardsesh/blob/main/integrations/kilter-links/TERMS.md) · [Privacy policy](https://github.com/boardsesh/boardsesh/blob/main/integrations/kilter-links/PRIVACY.md) · [Support](mailto:support@boardsesh.com)
