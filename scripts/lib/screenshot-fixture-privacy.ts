import { PSEUDONYMISED_PERSON_FIELDS, type ScreenshotFixtureManifest } from './screenshot-fixtures';

const personKeys = new Set(PSEUDONYMISED_PERSON_FIELDS.map((group) => group.idKey));
const textKeys = new Set(['comment', 'notes', 'message', 'body', 'caption', 'bio', 'text', 'description']);

/** Count objects once, without returning identifiers, paths, or free text. */
export function fixturePrivacyCounts(
  root: unknown,
  manifest: Pick<ScreenshotFixtureManifest, 'accountUserId' | 'approvedTestUserIds'>,
) {
  const approved = new Set([manifest.accountUserId, ...(manifest.approvedTestUserIds ?? [])]);
  const counts = { unapproved: 0, attributedEvents: 0, freeText: 0 };
  function visit(node: unknown, context = ''): void {
    if (!node || typeof node !== 'object') {
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((item) => visit(item, context));
      return;
    }
    const row = node as Record<string, unknown>;
    let unsafe = false;
    for (const [key, field] of Object.entries(row)) {
      if (field == null) {
        continue;
      }
      const person =
        key === 'id' || key === 'uuid'
          ? /^(?:user|actor|author|creator|owner|participant|profile)s?$/i.test(context) ||
            (['displayName', 'avatarUrl', 'username', 'email'].some((name) => Object.hasOwn(row, name)) &&
              !Object.hasOwn(row, 'userId'))
          : personKeys.has(key) || /userId$/i.test(key);
      if (
        /userIds$/i.test(key) &&
        (!Array.isArray(field) || field.some((id) => typeof id !== 'string' || !approved.has(id)))
      ) {
        unsafe = true;
      }
      if (person && (typeof field !== 'string' || !field || !approved.has(field))) {
        unsafe = true;
      }
      if ((key === 'actorDisplayName' || key === 'actorAvatarUrl') && !row.actorId) {
        unsafe = true;
      }
      if (textKeys.has(key) && typeof field === 'string' && field.trim()) {
        counts.freeText++;
      }
      visit(field, key);
    }
    if (unsafe) {
      counts.unapproved++;
      if (
        [
          'attemptCount',
          'climbedAt',
          'status',
          'sentAt',
          'occurredAt',
          'firstTickAt',
          'lastTickAt',
          'sends',
          'attempts',
        ].some((key) => Object.hasOwn(row, key))
      ) {
        counts.attributedEvents++;
      }
    }
  }
  visit(root);
  return counts;
}

export function assertFixturePrivacy(root: unknown, manifest: ScreenshotFixtureManifest): void {
  const { unapproved, freeText } = fixturePrivacyCounts(root, manifest);
  if (unapproved || freeText) {
    throw new Error(`Refusing unsanitized fixture (unapproved objects=${unapproved}, free text=${freeText})`);
  }
}
