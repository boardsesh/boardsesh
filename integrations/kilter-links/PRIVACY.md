# Boardsesh Links privacy policy

Marco de Jongh operates Boardsesh Links, a Reddit app for previewing public Boardsesh links and Kilter climbs. Contact [support@boardsesh.com](mailto:support@boardsesh.com) about privacy, access, corrections or removal.

## What happens on Reddit

When moderators enable replies, the app checks new posts and comments on Reddit for a single supported link. It checks the text, author, parent post, community, age and moderation status to decide whether to reply. It reads community settings to determine whether it can attach an image. The app does not need your Boardsesh login.

The app stores a marker containing the Reddit post or comment ID in Reddit's Devvit storage for up to 24 hours to prevent duplicate replies. It does not keep a separate copy of your post, comment or Reddit profile. Community settings remain with the Reddit installation.

## What goes to Boardsesh

For Kilter portal links and standard Kilter setups, the app sends the climb ID and wall angle to the Boardsesh API. For Kilter portal replies, Boardsesh can store a reusable short code for the public climb and board setup, including the angle. This mapping contains no Reddit identifiers. For a pasted bse.sh link, the app sends the public link prefix and code to the same API. For other Boardsesh links, including custom Kilter setups, it sends the supported page path. That path can contain a profile ID, setter name, playlist or session ID, daily activity date, board and tick IDs, place slug, board setup, climb name and ID, or a recap month, time zone and board filter. Reddit’s media service uses the same information to request the graphic. Boardsesh checks that the item is public before providing a preview. For join and daily feed paths the API checks the public audience independently of the link. The Boardsesh web service renders a daily image using the daily group ID after these checks. The app ignores access tokens, signed recaps and link-only content. The app does not send Reddit usernames, post or comment IDs, community names, tracking parameters or surrounding text to Boardsesh.

Boardsesh and its hosting providers process network requests, including the service making the request, for delivery, rate limiting and diagnostics. The app does not use these lookups for advertising or profiling. Opening a Boardsesh link yourself is a separate visit covered by the [Boardsesh privacy policy](https://www.boardsesh.com/privacy).

## Visibility and your choices

Reddit hosts the reply and any uploaded image. They may show public information such as a climb diagram and grade, playlist title, display name, avatar, climbing statistics, gym or board photo. Replies and images can remain after the duplicate marker expires or the original link is deleted. Reddit's [privacy policy](https://redditinc.com/policies/privacy-policy) describes its own processing and retention.

Include `[no bot]` when posting to skip a preview. Adding it to the original post also suppresses new previews in its comments. To remove an existing reply, contact the community moderators or email us with the reply link. Moderators can disable the app's replies.
