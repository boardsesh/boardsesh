import { describe, it, expect, vi, beforeEach } from 'vite-plus/test';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const trackGymFunnelEventBeforeNavigation = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/app/lib/gym-funnel-analytics', () => ({ trackGymFunnelEventBeforeNavigation }));

const GymOpenInApp = (await import('../gym-open-in-app')).default;

const GYM_UUID = '3f2a9c1e-7b4d-4e8a-9c2f-1a2b3c4d5e6f';

function renderButton(qrMedium: 'poster' | null = null) {
  render(
    <GymOpenInApp
      gymUuid={GYM_UUID}
      gymSlug="boulderwelt"
      qrMedium={qrMedium}
      boardTypes={['tension', 'kilter', 'kilter']}
      lead="Already have the app?"
      label="Open in Boardsesh"
    />,
  );
  return screen.getByText('Open in Boardsesh').closest('a');
}

beforeEach(() => {
  trackGymFunnelEventBeforeNavigation.mockClear();
});

describe('GymOpenInApp', () => {
  it("links to the gym's page in the app by uuid on a real anchor", () => {
    expect(renderButton()?.getAttribute('href')).toBe(`com.boardsesh.app://gyms/${GYM_UUID}`);
  });

  it('carries the printed-code pair into the app after a poster scan', () => {
    expect(renderButton('poster')?.getAttribute('href')).toBe(
      `com.boardsesh.app://gyms/${GYM_UUID}?src=qr&medium=poster`,
    );
  });

  it('is in the server HTML with its scheme link, marked nofollow for crawlers', () => {
    const html = renderToStaticMarkup(
      <GymOpenInApp
        gymUuid={GYM_UUID}
        gymSlug="boulderwelt"
        qrMedium={null}
        boardTypes={[]}
        lead="Already have the app?"
        label="Open in Boardsesh"
      />,
    );
    const anchor = /<a [^>]*href="com\.boardsesh\.app:\/\/gyms\/[^"]+"[^>]*>/.exec(html)?.[0] ?? '';
    expect(anchor).toContain(`href="com.boardsesh.app://gyms/${GYM_UUID}"`);
    expect(anchor).toContain('rel="nofollow"');
  });

  it('counts the tap without holding the navigation back', () => {
    const anchor = renderButton('poster');
    const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
    anchor?.dispatchEvent(clickEvent);

    expect(clickEvent.defaultPrevented).toBe(false);
    expect(trackGymFunnelEventBeforeNavigation).toHaveBeenCalledWith({
      name: 'Gym Open In App Clicked',
      properties: { gymSlug: 'boulderwelt', qrMedium: 'poster', boardTypes: 'kilter,tension' },
    });
  });
});
