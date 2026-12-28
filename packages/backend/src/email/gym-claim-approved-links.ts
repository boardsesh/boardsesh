// The links in the claim-approved email: how the new owner gets climbers to
// the gym. Pure, so which links a gym gets is a unit test, not an SMTP run.

/**
 * The guide in the docs (`help/share-your-gym`, titled "Get climbers to your
 * gym page"), in English like every email the backend sends. Spelled out rather
 * than built with `@boardsesh/docs-links`, which the backend doesn't depend on.
 */
export const SHARE_YOUR_GYM_GUIDE_URL = 'https://docs.boardsesh.com/en/help/share-your-gym';

export type GymClaimApprovedLink = { label: string; url: string; line: string };

/**
 * The gym page, the QR poster and the guide, each with one plain sentence. The
 * caller passes a slug only for a public gym (a gym can go private while a
 * claim waits, so the resolver asks when it sends); with none, the guide alone.
 */
export function gymClaimApprovedLinks(webOrigin: string, gymSlug: string | null): GymClaimApprovedLink[] {
  const guide = {
    label: 'How to get climbers here',
    url: SHARE_YOUR_GYM_GUIDE_URL,
    line: 'More ways to get your climbers onto the page, step by step.',
  };
  if (!gymSlug) {
    return [guide];
  }
  const gymUrl = `${webOrigin}/gym/${encodeURIComponent(gymSlug)}`;
  return [
    { label: 'Your gym page', url: gymUrl, line: 'This is the page climbers see. Send them the link.' },
    {
      label: 'Your QR poster',
      url: `${gymUrl}/poster`,
      line: 'Print it and put it up by the boards, so climbers can scan it at the wall.',
    },
    guide,
  ];
}
