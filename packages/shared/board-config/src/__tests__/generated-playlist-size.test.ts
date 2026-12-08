import { describe, expect, it } from 'vitest';
import { generatedPlaylistNamedSize, generatedPlaylistSizeName } from '../generated-playlist-size';

describe('generatedPlaylistSizeName', () => {
  it('names the size as the nightly mixes do', () => {
    expect(generatedPlaylistSizeName('decoy', 2, 2)).toBe('8 x 12');
    expect(generatedPlaylistSizeName('kilter', 1, 10)).toBe('12 x 12 with kickboard');
    expect(generatedPlaylistSizeName('tension', 10, 6)).toBe('12 high x 12 wide');
  });

  it('adds the description where two sizes of a layout share a name', () => {
    expect(generatedPlaylistSizeName('grasshopper', 1, 2)).toBe('Master 8 x 12');
    expect(generatedPlaylistSizeName('grasshopper', 1, 5)).toBe('Master 8 x 12 with Tweeners');
  });

  it('leaves the size out of a one-size layout', () => {
    expect(generatedPlaylistSizeName('touchstone', 1, 1)).toBeNull();
  });
});

describe('generatedPlaylistNamedSize', () => {
  it('reads the size back from the board words of every multi-size layout', () => {
    expect(generatedPlaylistNamedSize('decoy', 2, 'Dungeon Trainer 8 x 12')).toBe('8 x 12');
    expect(generatedPlaylistNamedSize('decoy', 2, 'Dungeon Trainer 12 x 12')).toBe('12 x 12');
    expect(generatedPlaylistNamedSize('kilter', 1, 'Kilter Board Original 12 x 12 without kickboard')).toBe(
      '12 x 12 without kickboard',
    );
  });

  it('takes the longest name when one size’s name ends another’s', () => {
    expect(generatedPlaylistNamedSize('grasshopper', 1, 'Grasshopper 2020 Master 8 x 12 with Tweeners')).toBe(
      'Master 8 x 12 with Tweeners',
    );
    expect(generatedPlaylistNamedSize('grasshopper', 1, 'Grasshopper 2020 Master 8 x 12')).toBe('Master 8 x 12');
  });

  it('says nothing for a one-size layout or words that name no size', () => {
    expect(generatedPlaylistNamedSize('touchstone', 1, 'Touchstone Winter 2020')).toBeNull();
    expect(generatedPlaylistNamedSize('decoy', 2, 'Dungeon Trainer')).toBeNull();
  });
});
