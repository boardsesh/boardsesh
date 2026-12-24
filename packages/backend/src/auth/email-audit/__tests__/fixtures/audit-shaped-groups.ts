/**
 * Groups of accounts that share an address, shaped like the audit of 2026-11-11: 28 of
 * two, one of three and one of seven. Which rows each member has decides its kind.
 */
export type OwnKind =
  | 'tick'
  | 'playlist'
  | 'follow-given'
  | 'gym-owner'
  | 'activity'
  | 'climb-event'
  | 'archive-note'
  | 'feed-actor'
  | 'role-granter'
  | 'grant-accepted';
export type ExcludedKind =
  | 'feed-recipient'
  | 'notification-recipient'
  | 'followed'
  | 'web-session'
  | 'staged-token'
  | 'follow-request-received'
  | 'blocked'
  | 'reported'
  | 'role-granted'
  | 'pending-invite';

interface MemberSpec {
  readonly own?: readonly OwnKind[];
  readonly excluded?: readonly ExcludedKind[];
  readonly stamped?: boolean;
  readonly password?: boolean;
  readonly providers?: readonly string[];
  readonly liveToken?: boolean;
  readonly deadToken?: boolean;
  readonly legacyResetLink?: boolean;
  /** Stores the group's normalized address exactly, making an exact-duplicate string. */
  readonly exactDuplicate?: boolean;
}

export interface GroupSpec {
  readonly kind: 'A' | 'B' | 'C' | 'D' | 'E';
  readonly members: readonly MemberSpec[];
}

const OWN_ROTATION: readonly OwnKind[] = [
  'tick',
  'playlist',
  'follow-given',
  'gym-owner',
  'activity',
  'climb-event',
  'archive-note',
  'feed-actor',
  'role-granter',
  'grant-accepted',
];

export function auditShapedGroups(): GroupSpec[] {
  const groups: GroupSpec[] = [];
  // 15 kind A pairs. Each first member's only data sits in a different table,
  // so an uncounted table (partitioned, non-public) would demote a group.
  for (let index = 0; index < 15; index += 1) {
    groups.push({
      kind: 'A',
      members: [
        { own: [OWN_ROTATION[index % OWN_ROTATION.length] ?? 'tick'], stamped: true, password: true },
        index < 11 ? { own: ['tick'], providers: ['google'] } : { own: ['tick'], password: true },
      ],
    });
  }
  groups.push({
    kind: 'A',
    members: [
      { own: ['tick'], stamped: true, password: true },
      { own: ['tick'], providers: ['apple'] },
      { stamped: true, password: true },
    ],
  });
  groups.push({
    kind: 'A',
    members: [
      { own: ['tick'], stamped: true, password: true },
      { own: ['playlist'], stamped: true, password: true, exactDuplicate: true },
      { own: ['tick'], providers: ['google'], exactDuplicate: true },
      { password: true, exactDuplicate: true, excluded: ['pending-invite'] },
      { stamped: true, password: true },
      { password: true, excluded: ['feed-recipient'] },
      { password: true },
    ],
  });
  for (let index = 0; index < 3; index += 1) {
    groups.push({
      kind: 'B',
      members: [
        { own: ['tick'], stamped: false, password: true, liveToken: true },
        {
          stamped: true,
          password: true,
          excluded: [
            'followed',
            'follow-request-received',
            'blocked',
            'reported',
            ...(index === 0 ? (['role-granted'] as const) : []),
          ],
        },
      ],
    });
  }
  for (let index = 0; index < 5; index += 1) {
    groups.push({
      kind: 'C',
      members: [
        { own: ['tick'], stamped: true, password: true, liveToken: index === 0 },
        {
          password: true,
          excluded: ['feed-recipient', 'web-session', ...(index === 1 ? (['staged-token'] as const) : [])],
          providers: index === 2 ? ['facebook'] : [],
          deadToken: index === 3,
          legacyResetLink: index === 0,
        },
      ],
    });
  }
  for (let index = 0; index < 5; index += 1) {
    groups.push({
      kind: 'D',
      members: [
        { own: ['tick'], stamped: true, password: true, liveToken: true },
        index < 3
          ? { providers: ['google'], excluded: ['notification-recipient'] }
          : { password: true, liveToken: true, excluded: ['notification-recipient'] },
      ],
    });
  }
  return groups;
}
