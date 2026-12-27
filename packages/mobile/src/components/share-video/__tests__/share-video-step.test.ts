import { beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({ canCrop: false }));
vi.mock('../../../lib/video-edit/exporter', () => ({ cropTools: () => ({ canCrop: phone.canCrop, canZoom: false }) }));

import type { LookedAt } from '../../../lib/share-video/look-at-video';
import { shareVideoStep, type StepFacts } from '../share-video-step';

const shot = (width: number, height: number) => ({ filmedMs: null, video: { width, height } }) as LookedAt;
const looked = shot(1080, 1920);
const READY: StepFacts = {
  isSignedIn: true,
  stage: { kind: 'ready', uri: 'file:///clip.mov', bytes: 42 },
  look: looked,
  access: { canPost: true, postingStopped: false, isAsking: false, isKnown: true },
  isOffline: false,
  purpose: 'post',
};
const step = (changes: Partial<StepFacts>) => shareVideoStep({ ...READY, ...changes });
const cant = { ...READY.access, canPost: false };
const GETTING = { kind: 'getting' };
const stoppedBy = (hurdle: string) => ({ kind: 'hurdle', hurdle });

beforeEach(() => {
  phone.canCrop = false;
});

describe('shareVideoStep', () => {
  it('lets somebody who can post choose a climb', () => {
    expect(step({})).toEqual({ kind: 'choose', looked, bytes: 42 });
  });

  it('asks to sign in before anything else', () => {
    expect(step({ isSignedIn: false, stage: { kind: 'failed', problem: 'too-large' } })).toEqual(
      stoppedBy('signed-out'),
    );
  });

  it.each(['several', 'too-large', 'phone-full', 'unreadable'] as const)('stops at a video that is %s', (problem) => {
    expect(step({ stage: { kind: 'failed', problem }, look: null })).toEqual(stoppedBy(problem));
  });

  it.each(['empty', 'unreadable'] as const)('stops at one that turns out to be %s', (look) => {
    expect(step({ look })).toEqual(stoppedBy(look));
    // Also for somebody who can't post: there is nothing else to do with it either.
    expect(step({ look, access: cant })).toEqual(stoppedBy(look));
  });

  it('waits for the file and for a look at it', () => {
    expect(step({ stage: { kind: 'copying' }, look: null })).toEqual(GETTING);
    expect(step({ look: null })).toEqual(GETTING);
  });

  it('never says that somebody can’t post while that is still being asked', () => {
    expect(step({ access: { ...cant, isAsking: true, isKnown: false } })).toEqual(GETTING);
  });

  it('says what kept it from finding out', () => {
    const access = { ...cant, isKnown: false };
    expect(step({ access, isOffline: true })).toEqual(stoppedBy('no-signal'));
    expect(step({ access })).toEqual(stoppedBy('no-answer'));
  });

  it('goes on without a signal when the last answer was yes', () => {
    expect(step({ isOffline: true })).toMatchObject({ kind: 'choose' });
  });

  it('tells somebody who can’t post apart from somebody we stopped', () => {
    expect(step({ access: cant })).toEqual({ kind: 'cant-post', reason: 'not-yet' });
    expect(step({ access: { ...cant, postingStopped: true } })).toEqual({ kind: 'cant-post', reason: 'stopped' });
  });

  it.each([
    ['sideways', shot(1920, 1080)],
    ['not-portrait', shot(1080, 1440)],
  ] as const)('takes no %s video for a climb', (reason, look) => {
    expect(step({ look })).toEqual({ kind: 'cant-post', reason });
    // They can still compare it, or add a link.
    expect(step({ look, purpose: 'compare' })).toMatchObject({ kind: 'choose', looked: look });
    expect(step({ look, purpose: 'link' })).toMatchObject({ kind: 'choose' });
  });

  it('takes any shape for a climb on a build that can crop', () => {
    phone.canCrop = true;
    expect(step({ look: shot(1920, 1080) })).toMatchObject({ kind: 'choose' });
    expect(step({ look: shot(1080, 1440) })).toMatchObject({ kind: 'choose' });
  });

  it('says nothing about the shape to somebody who can’t post any video', () => {
    expect(step({ look: shot(1920, 1080), access: cant })).toEqual({ kind: 'cant-post', reason: 'not-yet' });
  });

  it.each(['compare', 'link'] as const)('lets them choose a climb to %s with', (purpose) => {
    expect(step({ access: cant, purpose })).toMatchObject({ kind: 'choose' });
  });
});
