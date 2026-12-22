import { describe, expect, it, vi } from 'vite-plus/test';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { deriveGymCardModel, type GymCardDetail, type GymModelContext } from '@boardsesh/gym-finder';
import { finderGym, translateEnUs } from './finder-fixtures';

vi.mock('@/app/components/i18n/locale-link', () => ({
  default: React.forwardRef<HTMLAnchorElement, React.AnchorHTMLAttributes<HTMLAnchorElement>>(
    function MockLocaleLink(props, ref) {
      return <a ref={ref} {...props} />;
    },
  ),
}));

const { default: FinderPlaceCard } = await import('../finder-place-card');

const context: GymModelContext = {
  origin: null,
  units: 'metric',
  locale: 'en-GB',
  backendOrigin: 'https://api.example.test',
};

function renderCard({
  approximate = false,
  detail = { listingState: 'CLIMBER_LISTED', website: 'https://the-arch.example', canClaim: true },
  logoPath = null,
}: { approximate?: boolean; detail?: GymCardDetail; logoPath?: string | null } = {}) {
  const gym = finderGym('the-arch', { name: 'The Arch', approximate, logoPath });
  const onClose = vi.fn();
  const model = deriveGymCardModel({ gym, context, detail, boards: null, boardsStatus: 'loading' });
  render(
    <FinderPlaceCard
      model={model}
      translate={translateEnUs}
      claimHref="/gym/the-arch?claim=1"
      closeLabel="Close"
      onClose={onClose}
    />,
  );
  return { onClose };
}

describe('FinderPlaceCard', () => {
  it('names the gym and links to its page as the primary action', () => {
    renderCard();
    expect(screen.getByText('The Arch')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See gym' }).getAttribute('href')).toBe('/gym/the-arch');
  });

  it('offers directions to a gym on its own spot', () => {
    renderCard();
    expect(screen.getByRole('link', { name: 'Directions' })).toBeTruthy();
  });

  it('offers no directions to a gym that shares its spot', () => {
    renderCard({ approximate: true });
    expect(screen.queryByRole('link', { name: 'Directions' })).toBeNull();
  });

  it('opens the gym website as an untrusted link in a new tab', () => {
    renderCard();
    const website = screen.getByRole('link', { name: /the-arch\.example/ });
    expect(website.getAttribute('target')).toBe('_blank');
    expect(website.getAttribute('rel')).toBe('noopener noreferrer ugc');
  });

  it('offers the claim to a gym nobody runs yet', () => {
    renderCard();
    expect(screen.getByRole('link', { name: /Claim it/ }).getAttribute('href')).toBe('/gym/the-arch?claim=1');
  });

  it('hides the claim for a gym that runs its own listing', () => {
    renderCard({ detail: { listingState: 'RUN_BY_GYM', website: null, canClaim: false } });
    expect(screen.queryByRole('link', { name: /Claim it/ })).toBeNull();
  });

  it('shows the gym read’s logo over the snapshot one', () => {
    renderCard({
      logoPath: '/static/gym-logos/old.webp',
      detail: { listingState: 'CLIMBER_LISTED', website: null, logoUrl: '/static/gym-logos/new.webp' },
    });
    const logo = document.querySelector('img');
    expect(logo?.getAttribute('src')).toBe('https://api.example.test/static/gym-logos/new.webp');
  });

  it('closes from the ✕ button', () => {
    const { onClose } = renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});
