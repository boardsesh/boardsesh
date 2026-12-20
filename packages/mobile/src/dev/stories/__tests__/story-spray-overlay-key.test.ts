import { describe, expect, it } from 'vitest';
import { RENDERER_VERSION } from '../../../hooks/renderer-version';
import { isSprayOverlayCurrent, sprayOverlayLayoutId } from '../../../lib/spray/spray-privacy-generation';
import { storySprayOverlayKey } from '../story-spray-overlay-key';

describe('spray story overlays', () => {
  const config = JSON.stringify({ frames: 'p1r42' });

  it('survives native cache warmup without matching a private wall', () => {
    const key = storySprayOverlayKey('spray-liz', config);
    expect(key.startsWith(`v${RENDERER_VERSION}_story-spray-liz-`)).toBe(true);
    expect(isSprayOverlayCurrent(key)).toBe(true);
    expect(sprayOverlayLayoutId(key)).toBeNull();
  });

  it('reuses only the same photo and render configuration', () => {
    const key = storySprayOverlayKey('spray-liz', config);
    expect(storySprayOverlayKey('spray-liz', config)).toBe(key);
    expect(storySprayOverlayKey('spray-cherry', config)).not.toBe(key);
    expect(storySprayOverlayKey('spray-liz', JSON.stringify({ frames: 'p2r42' }))).not.toBe(key);
  });
});
