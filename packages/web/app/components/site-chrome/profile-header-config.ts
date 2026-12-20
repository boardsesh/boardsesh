/** The back bar the header draws on a profile page instead of the brand and nav. */
export type ProfileHeaderConfig = {
  userId: string;
  title: string;
  backUrl: string;
  isRoot: boolean;
};

/**
 * The profile back bar for a pathname (locale stripped), or null for the plain
 * header.
 *
 * A shared month (`/profile/{id}/recap/{month}`) gets the plain header: it is a
 * front door for someone who may never have heard of Boardsesh, and a back bar
 * would point them at a profile that may be private, under a "Profile" title
 * for a page that is about one month.
 */
export function getProfileHeaderConfig(pathname: string, t: (key: string) => string): ProfileHeaderConfig | null {
  const segments = pathname.split('/').filter(Boolean);

  if (segments[0] !== 'profile' || !segments[1] || segments[2] === 'recap') {
    return null;
  }

  const userId = segments[1];
  const childPage = segments[2];

  if (!childPage) {
    return {
      userId,
      title: t('header.profile'),
      backUrl: '/',
      isRoot: true,
    };
  }

  const childPageTitles: Record<string, string> = {
    statistics: t('header.statistics'),
    sessions: t('header.sessions'),
    climbs: t('header.createdClimbs'),
  };

  return {
    userId,
    title: childPageTitles[childPage] ?? t('header.profile'),
    backUrl: `/profile/${userId}`,
    isRoot: false,
  };
}
