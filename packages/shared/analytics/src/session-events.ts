export const SESSION_EVENTS = {
  // Deep-link session join. Fires once per genuine entry: opening an invite
  // for the session you are already in does not count (#6004; before that
  // change it did, so do not compare counts across it). Carries the id as both
  // `session_id` (its original name) and `sessionId` (what the invite events
  // below use), so the invite funnel can hold every step to one session.
  SessionJoined: 'Session Joined',
  // Session invites (#6004). The host's side, from the app's invite sheet:
  // Sheet Opened { sessionId }, then Shared { sessionId, method: 'copy_link' |
  // 'system_share', shareTarget? }. iOS reports whether the share sheet was
  // completed and to which app (`shareTarget`), so a dismissed sheet fires
  // nothing; Android reports neither, so `system_share` there means the sheet
  // was opened.
  SessionInviteSheetOpened: 'Session Invite Sheet Opened',
  SessionInviteShared: 'Session Invite Shared',
  // The invitee's side on www: the /join/{id} page rendered for someone
  // without the app. { sessionId, state: 'live' | 'dormant' | 'ended' |
  // 'not_found' | 'unavailable', hasHost, hasGym }. `sessionId` is left out
  // for `not_found`: that id is arbitrary text from the URL. A store click from
  // that page is `App Install Click` with `placement: 'join-page'`.
  SessionInvitePageViewed: 'Session Invite Page Viewed',
  // Same page, the "Open in the app" button: for someone who has the app and
  // landed on www anyway (a link tapped in another app's built-in browser).
  // { sessionId }. A click, not proof the app opened.
  SessionInviteOpenInAppClicked: 'Session Invite Open In App Clicked',
  // The invitee's side in the app: an invite that did NOT end in a join.
  // { sessionId, outcome: 'not_found' | 'ended' | 'host_away' |
  // 'sign_in_needed' | 'error', stage: 'preview' | 'join' }. `host_away` is a
  // good invite that cannot be joined yet: nobody is connected and the wall is
  // not one the backend names to a link holder. A join that worked is
  // `Session Joined`.
  SessionJoinOutcome: 'Session Join Outcome',
  // Live sessions (the crew rings on Home and the "Climbing here now"
  // block in the board sheet). Funnel: Shelf Viewed
  // { surface, count, state } → Card Tapped { surface, reason, viewerIsMember,
  // participantCount } → Live Session Joined { source } (fired by the join
  // screen, so it only counts joins that started on a live session).
  // `surface` is 'home_rings' | 'board_sheet'. Until the board moved into Home's
  // bar a tap on the board card's "N climbing here now" sent 'home_board_card'
  // with climbing_count; Home's Session tile never joins. 'home_rings' adds live_count, new_count and
  // seen_count, and its state is 'loaded' | 'withheld' | 'empty' |
  // 'following_nobody' | 'offline' | 'error', so every visit with the rings on
  // counts. 'withheld' has the counts of rings that were found too late to be
  // drawn on that visit: they show on the next one or after a pull. Before the
  // rings the rail sent 'home_rail', which counted session cards; the join
  // `source` from Home still says 'home_rail'. Start Session Prompt Tapped
  // { surface, variant } is the empty-state invitation; Home's Session tile
  // (#9611) sends it with surface and variant 'home_board_card'. Until then
  // Home's Session card (#6289) sent 'home_session_card'.
  LiveSessionsShelfViewed: 'Live Sessions Shelf Viewed',
  LiveSessionCardTapped: 'Live Session Card Tapped',
  LiveSessionJoined: 'Live Session Joined',
  StartSessionPromptTapped: 'Start Session Prompt Tapped',
} as const;
