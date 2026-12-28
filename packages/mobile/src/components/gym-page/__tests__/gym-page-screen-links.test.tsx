// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

// The gym page opened from a link: a cold start with nothing under it, and a
// printed code's scan. The stand-ins are in gym-page-screen-harness.ts.

// The stand-ins first: they mock the page's blocks and I/O before it loads.
import { routerMock, state, trackMock } from './gym-page-screen-harness';
import GymPageScreen from '../GymPageScreen';
import { makeGym } from './gym-page-screen-fixtures';
import { resetGymQrScansForTests } from '../../../lib/gym-qr-scan';
import { grantAnalyticsForTest } from '../../../../test/consent-fixture';

function qrScans() {
  return trackMock.mock.calls.filter(([name]) => name === 'Gym QR Scanned');
}

beforeEach(() => {
  resetGymQrScansForTests();
  grantAnalyticsForTest();
});

describe('GymPageScreen opened from a link', () => {
  it('goes Home from "not found" when a cold-start link left nothing under the page', () => {
    state.gymQuery = { ...state.gymQuery, data: null };
    routerMock.canGoBack.mockReturnValueOnce(false);
    render(<GymPageScreen />);
    fireEvent.click(screen.getByText('mobile.gymEdit.back'));
    expect(routerMock.back).not.toHaveBeenCalled();
    expect(routerMock.replace).toHaveBeenCalledWith('/(tabs)/home');
  });

  // `app/gym/[gym]/index.tsx` turns a poster's `?src=qr&medium=poster` into this.
  it('counts a scan the /gym/{slug} redirect handed over, with the gym slug', () => {
    state.params = { gym: 'crux', scannedFrom: 'poster' };
    render(<GymPageScreen />);
    expect(qrScans()).toEqual([['Gym QR Scanned', { medium: 'poster', gymSlug: 'crux' }]]);
  });

  // www's "Open in Boardsesh" carries the pair after www counted the scan.
  it("counts nothing for www's Open in Boardsesh hand-off", () => {
    state.params = { gym: 'gym-uuid-1', src: 'qr', medium: 'poster' };
    state.gymQuery = { ...state.gymQuery, data: makeGym() };
    render(<GymPageScreen />);
    expect(qrScans()).toEqual([]);
  });
});
