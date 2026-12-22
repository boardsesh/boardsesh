// @vitest-environment jsdom
//
// "Search all listings" answers the search it was asked for: loading, then the
// server's rows; a failure offers Retry; ✕ or a new search leaves it.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { GymModelContext } from '@boardsesh/gym-finder';
import type { GymFinderGym } from '@boardsesh/graphql/operations';

const read = vi.hoisted(() => ({
  data: undefined as { gyms: GymFinderGym[]; totalCount: number } | undefined,
  isError: false,
  names: [] as (string | undefined)[],
  refetch: vi.fn(),
}));
vi.mock('../../../lib/graphql/hooks/gym-finder', () => ({
  useGymFinderGyms: (_coords: null, filter: { name?: string }) => {
    read.names.push(filter.name);
    return {
      data: filter.name ? read.data : undefined,
      isError: Boolean(filter.name) && read.isError,
      isPlaceholderData: false,
      refetch: read.refetch,
    };
  },
}));

const { useAllListings } = await import('../use-all-listings');

const CONTEXT: GymModelContext = { origin: null, units: 'metric', locale: 'en-GB', backendOrigin: null };
const SHED: GymFinderGym = {
  uuid: 'uuid-shed',
  slug: 'shed',
  name: 'The Shed',
  address: 'Leeds',
  latitude: 53.8,
  longitude: -1.55,
  listingState: 'UNCLAIMED',
  boardSummaries: [],
};

function renderListings(query: string) {
  const openGymPage = vi.fn();
  const hook = renderHook(
    ({ text }) => useAllListings({ query: text, snapshot: null, context: CONTEXT, openGymPage }),
    { initialProps: { text: query } },
  );
  return { ...hook, openGymPage };
}

beforeEach(() => {
  read.data = undefined;
  read.isError = false;
  read.names = [];
  read.refetch.mockClear();
});

describe('useAllListings', () => {
  it('asks nothing until opened, then loads and lists the answers', () => {
    const { result, rerender } = renderListings('shed');
    expect(read.names.every((name) => name === undefined)).toBe(true);
    expect(result.current.status).toBe('off');
    act(() => result.current.open());
    expect(result.current.status).toBe('loading');
    read.data = { gyms: [SHED], totalCount: 1 };
    rerender({ text: 'shed' });
    expect(result.current.status).toBe('ready');
    expect(result.current.rows.map((row) => row.name)).toEqual(['The Shed']);
  });

  it("opens a row's gym page and ignores a key it does not hold", () => {
    read.data = { gyms: [SHED], totalCount: 1 };
    const { result, openGymPage } = renderListings('shed');
    act(() => result.current.open());
    act(() => result.current.openRow('nowhere'));
    act(() => result.current.openRow('shed'));
    expect(openGymPage).toHaveBeenCalledTimes(1);
    expect(openGymPage).toHaveBeenCalledWith('uuid-shed');
  });

  it('offers Retry after a failure', () => {
    read.isError = true;
    const { result } = renderListings('shed');
    act(() => result.current.open());
    expect(result.current.status).toBe('error');
    act(() => result.current.retry());
    expect(read.refetch).toHaveBeenCalled();
  });

  it('leaves on ✕ or a new search, and never opens for an empty field', () => {
    read.data = { gyms: [SHED], totalCount: 1 };
    const { result, rerender } = renderListings('shed');
    act(() => result.current.open());
    act(() => result.current.close());
    expect(result.current.status).toBe('off');
    act(() => result.current.open());
    rerender({ text: 'shedd' });
    expect(result.current.status).toBe('off');
    rerender({ text: 'shed' });
    expect(result.current.status).toBe('off');
    rerender({ text: '' });
    act(() => result.current.open());
    expect(result.current.status).toBe('off');
  });
});
