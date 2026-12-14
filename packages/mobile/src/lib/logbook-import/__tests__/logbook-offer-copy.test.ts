import { describe, expect, it } from 'vite-plus/test';
import {
  logbookOfferCopy,
  logbookOfferSinceFormat,
  logbookOfferTitle,
  type LogbookOfferCopyInput,
} from '../logbook-offer-copy';

const MARCH = '2026-03-04T10:00:00.000Z';

function offer(overrides: Partial<LogbookOfferCopyInput>): LogbookOfferCopyInput {
  return { audience: 'NEW_ACCOUNT', boardType: 'kilter', sendCount: 0, firstClimbedAt: null, ...overrides };
}

describe('logbookOfferTitle', () => {
  it('welcomes a new account whatever it has logged', () => {
    expect(logbookOfferTitle(offer({ audience: 'NEW_ACCOUNT', sendCount: 4 }))).toEqual({ kind: 'new-account' });
  });

  it('counts the sends of a climber with a few', () => {
    expect(logbookOfferTitle(offer({ audience: 'FEW_TICKS', sendCount: 8 }))).toEqual({
      kind: 'few-sends',
      sendCount: 8,
    });
  });

  it('gives a climber with no sends the welcome, not "0 sends here"', () => {
    expect(logbookOfferTitle(offer({ audience: 'FEW_TICKS', sendCount: 0 }))).toEqual({ kind: 'new-account' });
  });

  it('names when a climber who started from zero began', () => {
    expect(logbookOfferTitle(offer({ audience: 'STARTED_FROM_ZERO', sendCount: 140, firstClimbedAt: MARCH }))).toEqual({
      kind: 'sends-since',
      sendCount: 140,
      since: new Date(MARCH),
    });
  });

  it('says "climbing since" when none of those ticks were sends', () => {
    expect(logbookOfferTitle(offer({ audience: 'STARTED_FROM_ZERO', sendCount: 0, firstClimbedAt: MARCH }))).toEqual({
      kind: 'climbing-since',
      since: new Date(MARCH),
    });
  });

  it('falls back to the count when the start date is missing or unreadable', () => {
    expect(logbookOfferTitle(offer({ audience: 'STARTED_FROM_ZERO', sendCount: 30, firstClimbedAt: null }))).toEqual({
      kind: 'few-sends',
      sendCount: 30,
    });
    expect(logbookOfferTitle(offer({ audience: 'STARTED_FROM_ZERO', sendCount: 0, firstClimbedAt: 'soon' }))).toEqual({
      kind: 'new-account',
    });
  });

  it('never prints a negative or fractional count', () => {
    expect(logbookOfferTitle(offer({ audience: 'FEW_TICKS', sendCount: -2 }))).toEqual({ kind: 'new-account' });
    expect(logbookOfferTitle(offer({ audience: 'FEW_TICKS', sendCount: 3.7 }))).toEqual({
      kind: 'few-sends',
      sendCount: 3,
    });
  });
});

describe('logbookOfferCopy', () => {
  it('uses the Aurora body for Kilter, Tension and the smaller Aurora brands', () => {
    for (const boardType of ['kilter', 'tension', 'decoy', 'touchstone', 'grasshopper', 'soill']) {
      expect(logbookOfferCopy(offer({ boardType }))?.body).toBe('aurora');
    }
  });

  it('uses the MoonBoard body, which carries favorites and lists', () => {
    expect(logbookOfferCopy(offer({ boardType: 'moonboard' }))).toEqual({
      brand: 'moonboard',
      title: { kind: 'new-account' },
      body: 'moonboard',
    });
  });

  it('has no copy for a board Boardsesh cannot copy from, so the page never shows', () => {
    expect(logbookOfferCopy(offer({ boardType: 'spray' }))).toBeNull();
    expect(logbookOfferCopy(offer({ boardType: '' }))).toBeNull();
  });
});

describe('logbookOfferSinceFormat', () => {
  it('writes the month alone within the current year', () => {
    expect(logbookOfferSinceFormat(new Date(2026, 2, 4), new Date(2026, 11, 15))).toEqual({ month: 'long' });
  });

  it('adds the year to a start in an earlier year', () => {
    expect(logbookOfferSinceFormat(new Date(2025, 2, 4), new Date(2026, 0, 15))).toEqual({
      month: 'long',
      year: 'numeric',
    });
  });
});
