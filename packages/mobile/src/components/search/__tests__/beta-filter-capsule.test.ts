import { describe, expect, it, vi } from 'vitest';
import { buildClimbCapsules } from '../climb-capsules';
import { capsuleByKey, makeProps, mockT } from './climb-capsule-fixtures';

describe('beta filter capsule menu', () => {
  it('shows the selected missing-beta choice and forwards a new choice', () => {
    const onChangeBetaVideoFilter = vi.fn();
    const beta = capsuleByKey(
      buildClimbCapsules(
        makeProps({ pinnedChips: ['beta'], betaVideoFilter: 'without_beta', onChangeBetaVideoFilter }),
        mockT,
      ),
      'beta',
      'menu',
    );
    expect(beta).toMatchObject({
      selected: 'without_beta',
      active: true,
      label: 'mobile.filter.betaVideoFilter.without_beta',
    });
    expect(beta.options.map(({ value }) => value)).toEqual(['any', 'with_beta', 'without_beta', 'without_my_beta']);
    beta.onSelect('without_my_beta');
    expect(onChangeBetaVideoFilter).toHaveBeenCalledWith('without_my_beta');
  });

  it('hides and refuses the personal mode while signed out', () => {
    const onChangeBetaVideoFilter = vi.fn();
    const beta = capsuleByKey(
      buildClimbCapsules(
        makeProps({ pinnedChips: ['beta'], canFilterPersonalCollections: false, onChangeBetaVideoFilter }),
        mockT,
      ),
      'beta',
      'menu',
    );
    expect(beta.options.map(({ value }) => value)).toEqual(['any', 'with_beta', 'without_beta']);
    beta.onSelect('without_my_beta');
    expect(onChangeBetaVideoFilter).not.toHaveBeenCalled();
  });
});
