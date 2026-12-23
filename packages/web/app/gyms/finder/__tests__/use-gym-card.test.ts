import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { renderHook, waitFor } from '@testing-library/react';
import { QUANTUM_BOARD_FLAG } from '@boardsesh/board-config';
import { QUANTUM_MODELS, QUANTUM_SET_ID } from '@boardsesh/board-constants/quantum';
import { GET_GYM_BOARDS, GET_GYM_BY_SLUG, GYM_BOARD_SETUPS } from '@boardsesh/graphql/operations';

const request = vi.fn();
vi.mock('@/app/lib/graphql/client', () => ({ createGraphQLHttpClient: () => ({ request }) }));

const { useGymCard } = await import('../use-gym-card');

type GymRead = { uuid: string; listingState: string; website: string | null; logoUrl?: string | null };

const KILTER_BOARD = { uuid: 'b1', boardType: 'kilter', layoutId: 1, sizeId: 10, angle: 40, isAngleAdjustable: true };
// A released Quantum model, behind its launch flag.
const QUANTUM_BOARD = {
  uuid: 'b2',
  boardType: 'quantum',
  layoutId: QUANTUM_MODELS.xl.layoutId,
  sizeId: QUANTUM_MODELS.xl.sizeId,
  setIds: String(QUANTUM_SET_ID),
  angle: 40,
  isAngleAdjustable: false,
};

function answer(gym: GymRead, { setupsFail = false, gymBoards = [KILTER_BOARD] } = {}) {
  request.mockImplementation(async ({ document }: { document: unknown }) => {
    if (document === GET_GYM_BY_SLUG) {
      return { gymBySlug: gym };
    }
    if (document === GET_GYM_BOARDS) {
      return { gymBoards };
    }
    if (document === GYM_BOARD_SETUPS) {
      if (setupsFail) {
        throw new Error('Cannot query field "setupSource"');
      }
      return { gymBoards: [{ uuid: 'b1', setupSource: 'KILTER_SYNC' }] };
    }
    throw new Error('unexpected document');
  });
}

const GYM: GymRead = { uuid: 'g1', listingState: 'CLIMBER_LISTED', website: 'https://example.test' };

describe('useGymCard', () => {
  // A braced body: a returned function would run as this hook's teardown.
  beforeEach(() => {
    request.mockReset();
  });

  it('reads nothing without a gym', () => {
    const { result } = renderHook(() => useGymCard(null, true));
    expect(result.current.boardsStatus).toBe('loading');
    expect(request).not.toHaveBeenCalled();
  });

  it('says offline without asking the network', () => {
    const { result } = renderHook(() => useGymCard('the-arch', false));
    expect(result.current.boardsStatus).toBe('offline');
    expect(request).not.toHaveBeenCalled();
  });

  it('builds the detail and the boards with their setup sources', async () => {
    answer(GYM);
    const { result } = renderHook(() => useGymCard('the-arch', true));
    await waitFor(() => expect(result.current.boardsStatus).toBe('ready'));
    expect(result.current.detail).toMatchObject({
      listingState: 'CLIMBER_LISTED',
      website: 'https://example.test',
      canClaim: true,
    });
    expect(result.current.boards).toEqual([
      expect.objectContaining({ uuid: 'b1', boardType: 'kilter', setupSource: 'KILTER_SYNC' }),
    ]);
  });

  it('passes the gym read’s logo through: a value wins, null clears it', async () => {
    answer({ ...GYM, logoUrl: '/static/gym-logos/new.webp' });
    const replaced = renderHook(() => useGymCard('the-arch', true));
    await waitFor(() => expect(replaced.result.current.boardsStatus).toBe('ready'));
    expect(replaced.result.current.detail?.logoUrl).toBe('/static/gym-logos/new.webp');

    answer({ ...GYM, logoUrl: null });
    const cleared = renderHook(() => useGymCard('the-arch', true));
    await waitFor(() => expect(cleared.result.current.boardsStatus).toBe('ready'));
    expect(cleared.result.current.detail?.logoUrl).toBeNull();
  });

  it('leaves the logo to the snapshot when the read has no logo field', async () => {
    answer(GYM);
    const { result } = renderHook(() => useGymCard('the-arch', true));
    await waitFor(() => expect(result.current.boardsStatus).toBe('ready'));
    expect(result.current.detail?.logoUrl).toBeUndefined();
  });

  it('keeps the boards when an older backend cannot answer the setups', async () => {
    answer(GYM, { setupsFail: true });
    const { result } = renderHook(() => useGymCard('the-arch', true));
    await waitFor(() => expect(result.current.boardsStatus).toBe('ready'));
    expect(result.current.boards?.[0]?.setupSource).toBeNull();
  });

  it('no claim line for a gym that runs its own listing', async () => {
    answer({ ...GYM, listingState: 'RUN_BY_GYM' });
    const { result } = renderHook(() => useGymCard('the-arch', true));
    await waitFor(() => expect(result.current.boardsStatus).toBe('ready'));
    expect(result.current.detail?.canClaim).toBe(false);
  });

  it('keeps a board behind an off launch flag off the card, as the snapshot does', async () => {
    answer(GYM, { gymBoards: [KILTER_BOARD, QUANTUM_BOARD] });
    const { result } = renderHook(() => useGymCard('the-arch', true, {}));
    await waitFor(() => expect(result.current.boardsStatus).toBe('ready'));
    expect(result.current.boards?.map((board) => board.boardType)).toEqual(['kilter']);
  });

  it('shows that board once the page rendered with its flag on', async () => {
    answer(GYM, { gymBoards: [KILTER_BOARD, QUANTUM_BOARD] });
    const { result } = renderHook(() => useGymCard('the-arch', true, { [QUANTUM_BOARD_FLAG]: true }));
    await waitFor(() => expect(result.current.boardsStatus).toBe('ready'));
    expect(result.current.boards?.map((board) => board.boardType)).toEqual(['kilter', 'quantum']);
  });
});
