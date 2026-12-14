import type { Href } from 'expo-router';

export type ProfileLogbookLink = {
  /** Whose logbook. */
  userId: string;
  /** True only for the signed-in climber's own profile. */
  own: boolean;
  /** `YYYY-MM`: the month a Month by month row opens. Leave out for the whole logbook. */
  month?: string | null;
};

/**
 * Where a profile's logbook link goes, or null when there is nowhere to go. Every profile logbook link
 * (the Logbook card's See all, a Month by month row) is built here, so moving them to the logbook screen
 * that takes a scope (`/users/[userId]/logbook?period=month&month=YYYY-MM&source=profile_card`, #8706)
 * changes this one function.
 *
 * Until then only your own logbook has a screen, `/profile/logbook`, and it always opens on everything:
 * `month` is accepted and not sent. Someone else's logbook has no screen, so their links are null and
 * the owner route can never open it.
 */
export function profileLogbookHref({ own }: ProfileLogbookLink): Href | null {
  return own ? '/profile/logbook' : null;
}
