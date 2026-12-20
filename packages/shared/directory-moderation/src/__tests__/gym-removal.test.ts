import { describe, expect, it } from 'vitest';
import { gymRemovalOffer, gymReportReasonsFor } from '../gym-removal';
import { GYM_REPORT_REASONS } from '../reasons';

describe('gymRemovalOffer', () => {
  it('offers nothing before the answer is in', () => {
    expect(gymRemovalOffer(null)).toBeNull();
    expect(gymRemovalOffer(undefined)).toBeNull();
  });

  it('offers Delete gym when the owner may delete', () => {
    expect(gymRemovalOffer({ canDelete: true, deleteBlocker: null })).toEqual({ kind: 'delete' });
  });

  it('offers Ask us to remove it with the blocker', () => {
    expect(gymRemovalOffer({ canDelete: false, deleteBlocker: 'OTHER_BOARDS' })).toEqual({
      kind: 'ask',
      blocker: 'OTHER_BOARDS',
    });
    expect(gymRemovalOffer({ canDelete: false, deleteBlocker: 'CLAIMED' })).toEqual({
      kind: 'ask',
      blocker: 'CLAIMED',
    });
  });

  it('offers nothing to a viewer who is not the owner', () => {
    expect(gymRemovalOffer({ canDelete: false, deleteBlocker: null })).toBeNull();
  });

  it('offers nothing for a blocker a newer server added', () => {
    const fromNewerServer = { canDelete: false, deleteBlocker: 'SOMETHING_NEW' } as unknown as Parameters<
      typeof gymRemovalOffer
    >[0];
    expect(gymRemovalOffer(fromNewerServer)).toBeNull();
  });
});

describe('gymReportReasonsFor', () => {
  it('offers every reason to a climber', () => {
    expect(gymReportReasonsFor({ viewerCanEdit: false })).toEqual(GYM_REPORT_REASONS);
  });

  it('leaves out wrong details for someone who can fix them', () => {
    expect(gymReportReasonsFor({ viewerCanEdit: true })).toEqual(['duplicate', 'closed', 'not_a_gym', 'other']);
  });
});
