import { beforeEach, describe, expect, it, vi } from 'vitest';

const { trackMock } = vi.hoisted(() => ({ trackMock: vi.fn() }));
vi.mock('../analytics', () => ({ track: trackMock }));

import { isMadePublic, trackPlaylistMadePublic } from '../analytics-playlist';

beforeEach(() => trackMock.mockClear());

describe('Playlist Made Public', () => {
  it('sends the source and a closed-set board type', () => {
    trackPlaylistMadePublic('edit', 'moonboard');
    expect(trackMock).toHaveBeenCalledWith('Playlist Made Public', { source: 'edit', boardType: 'moonboard' });
  });

  it('sends a null board type for a board it does not know', () => {
    trackPlaylistMadePublic('create', 'not-a-board');
    expect(trackMock).toHaveBeenCalledWith('Playlist Made Public', { source: 'create', boardType: null });
  });

  it('counts only a move into Public', () => {
    expect(isMadePublic('public', 'only_me')).toBe(true);
    expect(isMadePublic('public', 'followers')).toBe(true);
    expect(isMadePublic('public', 'public')).toBe(false);
    expect(isMadePublic('followers', 'public')).toBe(false);
  });
});
