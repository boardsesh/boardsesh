import { describe, expect, it } from 'vite-plus/test';
import { gymClaimApprovedLinks, SHARE_YOUR_GYM_GUIDE_URL } from '../gym-claim-approved-links';

describe('the claim-approved email links', () => {
  it('links a public gym page, its QR poster and the guide, in that order', () => {
    expect(gymClaimApprovedLinks('https://www.boardsesh.com', 'crux hall').map((link) => link.url)).toEqual([
      'https://www.boardsesh.com/gym/crux%20hall',
      'https://www.boardsesh.com/gym/crux%20hall/poster',
      SHARE_YOUR_GYM_GUIDE_URL,
    ]);
  });

  it('gives a private or slug-less gym (null slug) the guide alone: no gym page, no poster', () => {
    expect(gymClaimApprovedLinks('https://www.boardsesh.com', null)).toEqual([
      expect.objectContaining({ label: 'How to get climbers here', url: SHARE_YOUR_GYM_GUIDE_URL }),
    ]);
  });
});
