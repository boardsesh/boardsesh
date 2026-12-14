import { beforeEach, describe, expect, it } from 'vite-plus/test';
import {
  decideLogbookOffer,
  isLogbookOfferReadSnoozed,
  isOtherLaunchScreen,
  LOGBOOK_OFFER_NONE_SNOOZE_MS,
  logbookOfferReplacesMoonBoardInvite,
  stampAfterLogbookOfferRead,
  stampForAccount,
  type LogbookOfferGateInput,
} from '../logbook-offer-gate';
import {
  claimLogbookOfferShownRecord,
  logbookOfferVerdictFor,
  noteLogbookOfferOpened,
  resetLogbookOfferSessionForTests,
  settleLogbookOfferVerdict,
  wasLogbookOfferOpenedThisLaunch,
} from '../logbook-offer-session';

const eligible: LogbookOfferGateInput = {
  enabled: true,
  signedIn: true,
  ready: true,
  userId: 'user-1',
  shownThisLaunch: false,
  firstBoardPickerShown: false,
  offline: false,
  offerReadSnoozed: false,
  onTabs: true,
  otherScreenThisLaunch: false,
  launchedByDeepLink: false,
  onboardingSeen: true,
  offer: { boardType: 'kilter' },
};

describe('decideLogbookOffer', () => {
  it('shows the page to a signed-in climber on the tabs with an offer', () => {
    expect(decideLogbookOffer(eligible)).toBe('show');
  });

  it('never shows it with the flag off or signed out', () => {
    expect(decideLogbookOffer({ ...eligible, enabled: false })).toBe('none');
    expect(decideLogbookOffer({ ...eligible, signedIn: false })).toBe('none');
  });

  it('waits for the launch, the flags, consent and the profile', () => {
    expect(decideLogbookOffer({ ...eligible, ready: false })).toBe('wait');
    expect(decideLogbookOffer({ ...eligible, userId: undefined })).toBe('wait');
  });

  it('shows at most once per launch', () => {
    expect(decideLogbookOffer({ ...eligible, shownThisLaunch: true })).toBe('none');
  });

  it('leaves a launch that showed the first-board picker to the first-board path', () => {
    expect(decideLogbookOffer({ ...eligible, firstBoardPickerShown: true })).toBe('none');
  });

  it('never stacks on another prompt or screen from this launch', () => {
    expect(decideLogbookOffer({ ...eligible, otherScreenThisLaunch: true })).toBe('none');
  });

  it('waits while the first screen settles', () => {
    expect(decideLogbookOffer({ ...eligible, onTabs: false })).toBe('wait');
  });

  it('never shows offline, even with an offer in hand', () => {
    expect(decideLogbookOffer({ ...eligible, offline: true })).toBe('none');
  });

  it('skips the launch without a read while a null answer is fresh', () => {
    expect(decideLogbookOffer({ ...eligible, offerReadSnoozed: true, offer: undefined })).toBe('none');
  });

  it('steps aside for a deep link and an unfinished walkthrough', () => {
    expect(decideLogbookOffer({ ...eligible, launchedByDeepLink: true })).toBe('none');
    expect(decideLogbookOffer({ ...eligible, onboardingSeen: false })).toBe('none');
  });

  it('waits for the reads', () => {
    expect(decideLogbookOffer({ ...eligible, launchedByDeepLink: undefined })).toBe('wait');
    expect(decideLogbookOffer({ ...eligible, onboardingSeen: undefined })).toBe('wait');
    expect(decideLogbookOffer({ ...eligible, offer: undefined })).toBe('wait');
  });

  it('skips silently with no offer, a failed read or a board it cannot copy from', () => {
    expect(decideLogbookOffer({ ...eligible, offer: null })).toBe('none');
    expect(decideLogbookOffer({ ...eligible, offer: { boardType: 'spray' } })).toBe('none');
  });
});

describe('the 7-day quiet after a null answer', () => {
  const NOW = Date.UTC(2026, 11, 15);
  const DAY = 24 * 60 * 60 * 1000;

  it('lasts 7 days', () => {
    expect(LOGBOOK_OFFER_NONE_SNOOZE_MS).toBe(7 * DAY);
  });

  it('starts on a null answer and skips the read until it runs out', () => {
    const stamp = stampAfterLogbookOfferRead('none', 'user-1', NOW, null);
    expect(stamp).toEqual({ userId: 'user-1', until: NOW + 7 * DAY });
    expect(isLogbookOfferReadSnoozed(stamp, 'user-1', NOW + 6 * DAY)).toBe(true);
    expect(isLogbookOfferReadSnoozed(stamp, 'user-1', NOW + 7 * DAY)).toBe(false);
  });

  it('ignores a stamp written while the clock ran ahead', () => {
    // Stamped on a clock a month fast, read once the clock is put right: the read runs again.
    const stamp = stampAfterLogbookOfferRead('none', 'user-1', NOW + 30 * DAY, null);
    expect(isLogbookOfferReadSnoozed(stamp, 'user-1', NOW)).toBe(false);
  });

  it('never quiets the read for another account', () => {
    const stamp = stampAfterLogbookOfferRead('none', 'user-1', NOW, null);
    expect(isLogbookOfferReadSnoozed(stamp, 'user-2', NOW)).toBe(false);
    expect(isLogbookOfferReadSnoozed(null, 'user-1', NOW)).toBe(false);
    expect(isLogbookOfferReadSnoozed({ userId: 'user-1', until: Number.NaN }, 'user-1', NOW)).toBe(false);
  });

  it('does not cache a failed read, and leaves a standing stamp alone', () => {
    expect(stampAfterLogbookOfferRead('failed', 'user-1', NOW, null)).toBeNull();
    const stamp = { userId: 'user-1', until: NOW + DAY };
    expect(stampAfterLogbookOfferRead('failed', 'user-1', NOW, stamp)).toBe(stamp);
    expect(stampAfterLogbookOfferRead('failed', 'user-2', NOW, stamp)).toBeNull();
  });

  it('clears on an offer', () => {
    expect(stampAfterLogbookOfferRead('offer', 'user-1', NOW, { userId: 'user-1', until: NOW + DAY })).toBeNull();
  });

  it('clears on sign-out and on an account switch', () => {
    const stamp = { userId: 'user-1', until: NOW + DAY };
    expect(stampForAccount(stamp, null)).toBeNull();
    expect(stampForAccount(stamp, 'user-2')).toBeNull();
    expect(stampForAccount(stamp, 'user-1')).toBe(stamp);
  });
});

describe('logbookOfferReplacesMoonBoardInvite', () => {
  it('replaces the invite only when the offer is for a MoonBoard', () => {
    expect(logbookOfferReplacesMoonBoardInvite({ boardType: 'moonboard' })).toBe(true);
    expect(logbookOfferReplacesMoonBoardInvite({ boardType: 'kilter' })).toBe(false);
  });
});

describe('isOtherLaunchScreen', () => {
  it('counts any route but the tabs, and not the empty first frame', () => {
    expect(isOtherLaunchScreen('qa')).toBe(true);
    expect(isOtherLaunchScreen('moonboard-import')).toBe(true);
    expect(isOtherLaunchScreen('(tabs)')).toBe(false);
    expect(isOtherLaunchScreen(undefined)).toBe(false);
  });
});

describe('logbook offer session', () => {
  beforeEach(() => {
    resetLogbookOfferSessionForTests();
  });

  it('remembers the page opened this launch', () => {
    expect(wasLogbookOfferOpenedThisLaunch()).toBe(false);
    noteLogbookOfferOpened();
    expect(wasLogbookOfferOpenedThisLaunch()).toBe(true);
  });

  it('lets SHOWN be sent once per launch', () => {
    expect(claimLogbookOfferShownRecord()).toBe(true);
    expect(claimLogbookOfferShownRecord()).toBe(false);
  });

  it('reports off with the flag off, pending until the gate settles, then its word', () => {
    expect(logbookOfferVerdictFor('user-1', false)).toBe('off');
    expect(logbookOfferVerdictFor('user-1', true)).toBe('pending');
    settleLogbookOfferVerdict('user-1', 'shown');
    expect(logbookOfferVerdictFor('user-1', true)).toBe('shown');
  });

  it('keeps each account to its own verdict', () => {
    settleLogbookOfferVerdict('user-1', 'none');
    expect(logbookOfferVerdictFor('user-2', true)).toBe('pending');
    expect(logbookOfferVerdictFor(undefined, true)).toBe('pending');
  });
});
