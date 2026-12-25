import { describe, it, expect } from 'vite-plus/test';
import { calculateDeal, readCents, type RuleDraft } from '../deal-form';

const signup: RuleDraft = { target: 'signup', threshold: '10', repeats: '3', amount: '10' };

describe('deal editor budget', () => {
  it('allocates each recurring payment and the extra stack exactly once', () => {
    const drafts: RuleDraft[] = [
      signup,
      { ...signup, threshold: '30', amount: '20', repeats: '1' },
      { ...signup, target: 'activation', amount: '20', repeats: '1' },
      { ...signup, target: 'retention', threshold: '5', amount: '30', repeats: '1' },
    ];
    expect(calculateDeal('100', drafts)).toMatchObject({ totalCents: 10_000, balanced: true });
    expect(calculateDeal('99.99', drafts).balanced).toBe(false);
    expect(calculateDeal('100.01', drafts).balanced).toBe(false);
  });
  it('recognises decimal comma and period without floating point rounding', () => {
    expect(readCents('2,01')).toBe(201);
    expect(readCents('1.15')).toBe(115);
    expect(readCents('2.2')).toBe(220);
    expect(calculateDeal('0,30', [{ ...signup, amount: '0.10' }]).balanced).toBe(true);
  });
  it.each(['1e3', '-1', '1.234', '1,000.00', '1.2.3', '10000000.01', ''])(
    'rejects malformed or oversized amounts (%s)',
    (input) => {
      expect(readCents(input)).toBe(0);
    },
  );
  it('limits all payments and total target counts, even when monetary totals agree', () => {
    expect(
      calculateDeal('11000', [
        { ...signup, repeats: '1000' },
        { ...signup, repeats: '100' },
      ]).balanced,
    ).toBe(false);
    expect(calculateDeal('30', [{ ...signup, threshold: '500000000' }]).balanced).toBe(false);
    expect(calculateDeal('30', [{ ...signup, threshold: '1.2' }]).balanced).toBe(false);
    expect(
      calculateDeal(
        '930',
        Array.from({ length: 31 }, () => signup),
      ).balanced,
    ).toBe(false);
  });
});
