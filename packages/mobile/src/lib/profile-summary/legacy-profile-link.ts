import { myClimbsHref } from '../smart-playlists';
import { profileLogbookHref } from './logbook-href';

// The old Profile's links, read by the one-scroll Profile (#8682). The old tab had five sub-tabs
// picked by `?tab=` (`progress`, `sessions`, `logbook`, `climbs` labelled Created, `social`), and the
// first one-scroll build pushed its full logbook as `/profile/logbook`. Pushes, the MoonBoard import's
// "What came over" row and links outside the app still carry them, so each one lands where that
// content lives now. One table, here, so every caller resolves an old link the same way.
//
// | Old link                     | Now                                                          |
// | ---------------------------- | ------------------------------------------------------------ |
// | `?tab=progress`, no tab      | the top of the Profile                                       |
// | `?tab=sessions`              | All your sessions, pushed over the Profile                   |
// | `?tab=logbook`               | your Logbook screen, pushed over the Profile (`deep_link`)   |
// | `?tab=climbs`, `?tab=created` | My climbs (Discover), on Published                          |
// | `?tab=social`                | your followers, pushed over the Profile                      |
// | anything else, repeated tabs | the top of the Profile                                       |
// | `/profile/logbook?…`         | your Logbook screen, its scope kept (`deep_link`)            |

/** Who is looking: the logbook link needs their id, and waits while it is still being read. */
export type LegacyLinkViewer = { known: boolean; id: string | undefined };

export type LegacyProfileLinkTarget =
  /** Stay on the Profile: it is the old Progress, or the link names nothing that moved. */
  | { kind: 'top' }
  /** The viewer is not known yet; decide once they are. */
  | { kind: 'wait' }
  /** Push over the Profile, in the Profile tab's own stack, so Back returns to it. */
  | { kind: 'push'; href: LegacyProfileHref }
  /** Another tab's screen: navigate there, with its tab's root under it. */
  | { kind: 'navigate'; href: ReturnType<typeof myClimbsHref> };

export type LegacyProfileHref = { pathname: string; params?: Record<string, string> };

// The Profile tab's own copies of the shared routes, so the push stays in this tab and keeps its bar.
const OWN_LOGBOOK_PATHNAME = '/(tabs)/profile/users/[userId]/logbook';
const OWN_SESSIONS_PATHNAME = '/(tabs)/profile/sessions';
const OWN_CONNECTIONS_PATHNAME = '/(tabs)/profile/users/connections';

function single(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** Where an old `?tab=` link on your own Profile tab goes. */
export function legacyProfileTabTarget(
  tab: string | string[] | undefined,
  viewer: LegacyLinkViewer,
): LegacyProfileLinkTarget {
  switch (single(tab)) {
    case 'sessions':
      return { kind: 'push', href: { pathname: OWN_SESSIONS_PATHNAME } };
    case 'climbs':
    case 'created':
      return { kind: 'navigate', href: myClimbsHref('published', 'other') };
    case 'logbook':
    case 'social':
      return viewerTarget(single(tab) === 'logbook' ? 'logbook' : 'social', viewer);
    default:
      return { kind: 'top' };
  }
}

function viewerTarget(kind: 'logbook' | 'social', viewer: LegacyLinkViewer): LegacyProfileLinkTarget {
  if (!viewer.known) {
    return { kind: 'wait' };
  }
  if (!viewer.id) {
    return { kind: 'top' };
  }
  if (kind === 'social') {
    return {
      kind: 'push',
      href: { pathname: OWN_CONNECTIONS_PATHNAME, params: { userId: viewer.id, mode: 'followers' } },
    };
  }
  return { kind: 'push', href: ownLogbookHref(viewer.id, {}) };
}

/** The scope params `/profile/logbook` may carry on to the Logbook screen; it checks every one. */
const FORWARDED_LOGBOOK_PARAMS = ['period', 'month', 'year', 'boardType', 'layoutId'] as const;

export type LegacyLogbookParams = Partial<Record<(typeof FORWARDED_LOGBOOK_PARAMS)[number], string | string[]>>;

function ownLogbookHref(userId: string, params: LegacyLogbookParams): LegacyProfileHref {
  const { params: base } = profileLogbookHref({ userId, source: 'deep_link' });
  const forwarded: Record<string, string> = { ...base };
  for (const key of FORWARDED_LOGBOOK_PARAMS) {
    const value = single(params[key]);
    if (value !== undefined) {
      forwarded[key] = value;
    }
  }
  return { pathname: OWN_LOGBOOK_PATHNAME, params: forwarded };
}

/** Where the old `/profile/logbook` route sends you: your Logbook screen, on the scope the link named. */
export function legacyLogbookRouteTarget(
  params: LegacyLogbookParams,
  viewer: LegacyLinkViewer,
): LegacyProfileLinkTarget {
  if (!viewer.known) {
    return { kind: 'wait' };
  }
  return viewer.id ? { kind: 'push', href: ownLogbookHref(viewer.id, params) } : { kind: 'top' };
}
